//! A Codex session end to end, on real Codex and real Claude.
//!
//! # Runtime gating
//!
//! Built only with the `real-claude-tests` feature (the `[[test]]` entry's
//! `required-features`, as `multi_session_real_claude` is), and even then a
//! no-op unless `TUG_REAL_CODEX=1`. It needs:
//!
//! - `codex` at or above Tug's floor on `PATH` or in Homebrew's prefix;
//! - the developer's ChatGPT sign-in, the `openai/credential.json` file in
//!   Tug's data directory that `tugtool openai login` writes, which every
//!   tugcast of the run is pointed at;
//! - a compiled `tugcode` beside `tugcast` (`tugrust/scripts/compile-tugcode.sh
//!   tugrust/target/debug/tugcode`);
//! - the developer's Claude login, for the turn the line spends on Claude.
//!
//! ```sh
//! cd tugrust
//! cargo build -p tugcast
//! TUG_REAL_CODEX=1 cargo nextest run -p tugcast --features real-claude-tests \
//!   --test codex_real_session --no-capture
//! ```
//!
//! # What it proves
//!
//! One line of work, in a scratch project, with every ledger in a temp dir and
//! the sign-in read from where the app reads it:
//!
//! 1. A Codex turn runs a shell command and writes a file, each through the
//!    permission dialog answered allow: a `Bash` and a `Write` tool use stream,
//!    the file is on disk, the change ledger holds a `file_events` row for it,
//!    and the journal reads back through `tugcore::session_transcript` as one
//!    turn.
//! 2. tugcast restarts, the session resumes, and a replay brings the turn back.
//! 3. The line switches to Claude, which answers with a word only Codex's turn
//!    said; it switches back, and Codex answers with a word only Claude's turn
//!    said. One line, three runs.
//! 4. A replay of the line gives each user turn once, in the order it was made.

#![allow(dead_code)]

use std::path::{Path, PathBuf};
use std::time::Duration;

mod common;

use common::{TestTugcast, TestWs, fresh_session_id};

/// How long a running turn may stream nothing before the test gives up on it.
/// A live turn sends a frame every few seconds; a session that died sends
/// none, and is failed here with what it did send rather than waited out.
const TURN_SILENCE: Duration = Duration::from_secs(45);
/// How long a spawn's ack, a state change or a replay may take.
const STATE_TIMEOUT: Duration = Duration::from_secs(30);

/// Words each engine is told and the other is asked for. Unusual enough that
/// an answer containing one did not guess it.
const CODEX_WORD: &str = "PERSIMMON";
const CLAUDE_WORD: &str = "MARIGOLD";

/// Each user turn opens with its own marker, so a replay can be read for
/// order and for duplicates by the markers alone.
const TURN_ONE: &str = "Turn one.";
const TURN_TWO: &str = "Turn two.";
const TURN_THREE: &str = "Turn three.";

fn real_codex_enabled() -> bool {
    matches!(
        std::env::var("TUG_REAL_CODEX").as_deref(),
        Ok("1") | Ok("true") | Ok("yes")
    )
}

/// The checkout this test runs from: tugcast's `--source-tree`, so the
/// spawned Claude loads the plugin produced from the repository's `tugplug/`.
fn checkout_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../..")
        .canonicalize()
        .expect("checkout root")
}

/// Every place the run writes, under one temp dir.
struct Scratch {
    _dir: tempfile::TempDir,
    root: PathBuf,
    project: PathBuf,
    bank: PathBuf,
}

impl Scratch {
    fn new() -> Self {
        let dir = tempfile::Builder::new()
            .prefix("codex-real-")
            .tempdir()
            .expect("scratch dir");
        let root = dir.path().canonicalize().expect("canonical scratch");
        let project = root.join("project");
        std::fs::create_dir_all(&project).expect("project dir");
        std::fs::write(project.join("README.md"), "A scratch project.\n").expect("readme");
        let status = std::process::Command::new("git")
            .args(["init", "-q"])
            .current_dir(&project)
            .status()
            .expect("git init");
        assert!(status.success(), "git init failed in {}", project.display());
        let bank = root.join("tugbank.db");
        Self {
            _dir: dir,
            root,
            project,
            bank,
        }
    }

    fn changes_db(&self) -> PathBuf {
        self.root.join("changes.db")
    }

    fn codex_root(&self) -> PathBuf {
        self.root.join("codex")
    }

    /// The environment every tugcast of this run gets. The data dir, the
    /// instance's ledger and every machine-wide ledger live under the scratch
    /// dir, except the ChatGPT sign-in, which is read from the file the app
    /// reads.
    fn env(&self) -> Vec<(String, String)> {
        let s = |p: PathBuf| p.to_string_lossy().into_owned();
        let instance = "codex-real";
        vec![
            ("TUG_DATA_DIR".into(), s(self.root.join("data"))),
            ("TUG_INSTANCE_ID".into(), instance.into()),
            (
                "TUG_SESSIONS_DB".into(),
                s(self
                    .root
                    .join("data/Tug/instances")
                    .join(instance)
                    .join("sessions.db")),
            ),
            ("TUG_CHANGES_DB".into(), s(self.changes_db())),
            (
                "TUG_SESSION_INDEX_DB".into(),
                s(self.root.join("session_index.db")),
            ),
            ("TUG_SEMANTIC_DB".into(), s(self.root.join("semantic.db"))),
            (
                "TUG_REPORT_GAPS_DB".into(),
                s(self.root.join("report_gaps.db")),
            ),
            (
                "TUG_PROMPT_HISTORY_DB".into(),
                s(self.root.join("prompt_history.db")),
            ),
            ("TUG_CODEX_ROOT".into(), s(self.codex_root())),
            (
                "TUG_OPENAI_CREDENTIAL_FILE".into(),
                s(developer_credential_file()),
            ),
        ]
    }

    async fn tugcast(&self) -> TestTugcast {
        let env = self.env();
        let pairs: Vec<(&str, &str)> = env.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
        TestTugcast::spawn_with_env(&checkout_root(), self.bank.clone(), None, &pairs).await
    }
}

/// The developer's ChatGPT sign-in: the record in Tug's own data directory,
/// resolved before this run points `TUG_DATA_DIR` at its scratch dir.
fn developer_credential_file() -> PathBuf {
    tugcore::instance::base_data_dir()
        .join("openai")
        .join(tugopenai::store::CREDENTIAL_FILE_NAME)
}

/// The one card the line lives on.
const CARD: &str = "card-codex";

/// Send a `spawn_session` for the card and return the session the
/// `spawn_session_ok` seats it on — which, for a resumed Codex segment, is the
/// segment's own id, the Codex thread's.
async fn send_spawn(
    ws: &mut TestWs,
    tug_session_id: &str,
    project: &Path,
    line_id: &str,
    mode: &str,
    engine: Option<&str>,
    switch_from: Option<&str>,
) -> String {
    let mut payload = serde_json::json!({
        "action": "spawn_session",
        "card_id": CARD,
        "tug_session_id": tug_session_id,
        "project_dir": project.to_string_lossy(),
        "session_mode": mode,
        "line_id": line_id,
    });
    let obj = payload.as_object_mut().expect("object");
    if let Some(engine) = engine {
        obj.insert("engine".into(), engine.into());
    }
    if let Some(from) = switch_from {
        obj.insert("switch_from".into(), from.into());
    }
    ws.send_control_payload(payload).await;
    match ws
        .await_control_action("spawn_session_ok", CARD, STATE_TIMEOUT)
        .await
    {
        Ok(ack) => ack["tug_session_id"]
            .as_str()
            .expect("spawn_session_ok names its session")
            .to_owned(),
        Err(reason) => panic!(
            "spawn_session for {tug_session_id} ({mode}) was not acknowledged ({reason}); frames: {:#?}",
            seen(ws).await
        ),
    }
}

/// Every frame still buffered, for a failure message.
async fn seen(ws: &mut TestWs) -> Vec<String> {
    ws.buffered_after(Duration::from_millis(200))
        .await
        .into_iter()
        .filter(|f| f.payload != serde_json::Value::Null)
        .map(|f| format!("{:?} {}", f.feed_id, f.payload))
        .collect()
}

/// Wait for `tug_session_id` to reach `state`, and on a miss fail with every
/// frame that did arrive.
async fn await_state(ws: &mut TestWs, tug_session_id: &str, state: &str) {
    if let Err(reason) = ws
        .await_session_state(tug_session_id, state, STATE_TIMEOUT)
        .await
    {
        panic!(
            "{tug_session_id} never reached {state} ({reason}); frames: {:#?}",
            seen(ws).await
        );
    }
}

/// What one turn streamed.
#[derive(Default)]
struct TurnRecord {
    events: Vec<serde_json::Value>,
    /// What the session streamed before the prompt went out: a spawn's
    /// `session_init`, a resume's own replay.
    before: Vec<serde_json::Value>,
    /// Tool names whose approval was asked for and answered allow.
    approved: Vec<String>,
}

impl TurnRecord {
    fn tool_uses(&self) -> Vec<&str> {
        self.events
            .iter()
            .filter(|e| e["type"] == "tool_use")
            .filter_map(|e| e["tool_name"].as_str())
            .collect()
    }

    fn assistant_text(&self) -> String {
        self.events
            .iter()
            .filter(|e| e["type"] == "assistant_text")
            .filter_map(|e| e["text"].as_str())
            .collect::<Vec<_>>()
            .join("")
    }

    fn session_id(&self) -> Option<String> {
        self.before
            .iter()
            .chain(self.events.iter())
            .find(|e| e["type"] == "session_init")
            .and_then(|e| e["session_id"].as_str())
            .map(str::to_owned)
    }
}

/// Walk one turn to its `turn_complete`, answering every approval allow.
/// Whatever the session streamed before the prompt (a resume's own replay)
/// is set aside first, so a replayed `turn_complete` cannot end the walk.
async fn run_turn(ws: &mut TestWs, tug_session_id: &str, prompt: &str) -> TurnRecord {
    let mut turn = TurnRecord::default();
    while let Ok(event) = ws
        .next_code_output(tug_session_id, Duration::from_secs(2))
        .await
    {
        turn.before.push(event);
    }
    ws.send_code_input(tug_session_id, prompt).await;
    loop {
        let event = match ws.next_code_output(tug_session_id, TURN_SILENCE).await {
            Ok(event) => event,
            Err(reason) => panic!(
                "turn {prompt:?} went silent ({reason}); it streamed {:#?}; other frames: {:#?}",
                turn.events,
                seen(ws).await
            ),
        };
        if event["type"] == "control_request_forward" && event["is_question"] != true {
            let request_id = event["request_id"].as_str().expect("request_id").to_owned();
            turn.approved
                .push(event["tool_name"].as_str().unwrap_or_default().to_owned());
            ws.send_tool_approval(tug_session_id, &request_id, "allow", None, None)
                .await;
        }
        let done = event["type"] == "turn_complete";
        turn.events.push(event);
        if done {
            return turn;
        }
    }
}

/// Ask for a replay of `tug_session_id`'s line and return its frames, every
/// `replay_batch` opened into the frames it carries.
async fn replay(ws: &mut TestWs, tug_session_id: &str) -> Vec<serde_json::Value> {
    ws.send_control_payload(serde_json::json!({
        "action": "request_replay",
        "tug_session_id": tug_session_id,
        "reason": "page",
    }))
    .await;
    let (raw, missed) = ws
        .collect_code_output_until_partial(tug_session_id, "replay_complete", STATE_TIMEOUT)
        .await;
    if let Some(reason) = missed {
        panic!(
            "the replay of {tug_session_id} did not complete ({reason}); it streamed {raw:#?}; \
             other frames: {:#?}",
            seen(ws).await
        );
    }
    let mut frames = Vec::new();
    for frame in raw {
        if frame["type"] == "replay_batch" {
            frames.extend(frame["frames"].as_array().cloned().unwrap_or_default());
        } else {
            frames.push(frame);
        }
    }
    frames
}

/// The text of every user turn a replay opened, in order, read block by
/// block as every reader does: a block of Tug's own (the `tug:handover` block
/// a switched-to Claude turn carries) is dropped by tugcore's rule.
fn replayed_user_texts(frames: &[serde_json::Value]) -> Vec<String> {
    frames
        .iter()
        .filter(|f| f["type"] == "add_user_message")
        .map(|f| {
            f["content"]
                .as_array()
                .map(|blocks| {
                    blocks
                        .iter()
                        .filter_map(|b| b["text"].as_str())
                        .map(tugcore::session_transcript::keep_user_text)
                        .filter(|text| !text.is_empty())
                        .collect::<Vec<_>>()
                        .join("\n")
                })
                .unwrap_or_default()
        })
        .collect()
}

/// Every `.jsonl` under `dir`, at any depth.
fn journals_under(dir: &Path) -> Vec<PathBuf> {
    let mut found = Vec::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(next) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&next) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else if path.extension().is_some_and(|e| e == "jsonl") {
                found.push(path);
            }
        }
    }
    found
}

/// The `file_events` rows naming `file`, as `(tug_session_id, tool_name)`.
fn file_events_for(changes_db: &Path, file: &str) -> Vec<(String, String)> {
    let conn = rusqlite::Connection::open_with_flags(
        changes_db,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .expect("open the scratch changes ledger");
    let mut stmt = conn
        .prepare("SELECT tug_session_id, tool_name FROM file_events WHERE file_path LIKE ?1")
        .expect("prepare");
    stmt.query_map([format!("%{file}")], |row| Ok((row.get(0)?, row.get(1)?)))
        .expect("query")
        .map(|r| r.expect("row"))
        .collect()
}

#[tokio::test]
async fn codex_session_end_to_end() {
    if !real_codex_enabled() {
        return;
    }
    let scratch = Scratch::new();
    let project = scratch.project.clone();
    let line_id = uuid::Uuid::new_v4().to_string();
    let codex_session = fresh_session_id();

    // ---- 1. A Codex turn: a command and a file, each approved ----------------
    eprintln!("codex_real_session: 1. a Codex turn with a command and a file");
    let codex_thread = {
        let tc = scratch.tugcast().await;
        let mut ws = TestWs::connect(tc.port).await;
        send_spawn(
            &mut ws,
            &codex_session,
            &project,
            &line_id,
            "new",
            Some("codex"),
            None,
        )
        .await;
        await_state(&mut ws, &codex_session, "pending").await;

        let turn = run_turn(
            &mut ws,
            &codex_session,
            &format!(
                "{TURN_ONE} Run the shell command `mkdir -p probe && date > probe/stamp.txt`. \
                 Then create a file named notes.txt in the project root containing the single \
                 line `hello from codex`, writing it with your apply_patch file-editing tool, \
                 not with a shell command. When both are done, reply with the code word \
                 {CODEX_WORD} and nothing else."
            ),
        )
        .await;

        let tools = turn.tool_uses();
        assert!(
            tools.contains(&"Bash"),
            "expected a Bash tool use; got {tools:?}"
        );
        assert!(
            tools.contains(&"Write"),
            "expected a Write tool use; got {tools:?}"
        );
        assert!(
            !turn.approved.is_empty(),
            "expected the turn to ask for approval at least once; it streamed {:#?}",
            turn.events
        );
        assert_eq!(
            turn.events.last().unwrap()["result"],
            "success",
            "turn result"
        );
        assert!(
            project.join("probe/stamp.txt").is_file(),
            "the command's file is missing"
        );
        let notes = std::fs::read_to_string(project.join("notes.txt")).expect("notes.txt");
        assert!(
            notes.contains("hello from codex"),
            "notes.txt holds {notes:?}"
        );
        assert!(
            turn.assistant_text().to_uppercase().contains(CODEX_WORD),
            "Codex did not say its word: {:?}",
            turn.assistant_text()
        );

        // The change ledger attributes the write to this session.
        let rows = file_events_for(&scratch.changes_db(), "notes.txt");
        assert!(
            rows.iter()
                .any(|(sid, tool)| sid == &codex_session && tool == "Write"),
            "expected a Write file_events row for notes.txt from {codex_session}; got {rows:?}"
        );

        // The journal reads back as one turn.
        let journals = journals_under(&scratch.codex_root().join("journals"));
        assert_eq!(
            journals.len(),
            1,
            "expected one Codex journal; found {journals:?}"
        );
        let transcript = tugcore::session_transcript::read(&journals[0]);
        assert_eq!(
            transcript.turns.len(),
            1,
            "the journal should read as one turn: {transcript:#?}"
        );
        assert!(transcript.turns[0].user.contains(TURN_ONE));

        let thread = turn
            .session_id()
            .expect("session_init carried the thread id");
        ws.send_close_session(CARD, &codex_session).await;
        drop(ws);
        drop(tc);
        thread
    };

    // ---- 2. Restart, resume, replay -----------------------------------------
    // After its first turn the segment is recorded under its Codex thread's
    // id, which is the id the picker lists and a resume names.
    eprintln!("codex_real_session: 2. restart tugcast, resume {codex_thread}, replay");
    let tc = scratch.tugcast().await;
    let mut ws = TestWs::connect(tc.port).await;
    let codex_seat = send_spawn(
        &mut ws,
        &codex_thread,
        &project,
        &line_id,
        "resume",
        None,
        None,
    )
    .await;
    assert_eq!(
        codex_seat, codex_thread,
        "the resume should seat the Codex segment"
    );
    await_state(&mut ws, &codex_seat, "pending").await;
    let frames = replay(&mut ws, &codex_seat).await;
    let users = replayed_user_texts(&frames);
    assert_eq!(users.len(), 1, "replay after restart: {users:?}");
    assert!(
        users[0].contains(TURN_ONE),
        "replay after restart: {users:?}"
    );
    assert!(
        frames
            .iter()
            .any(|f| f["type"] == "tool_use" && f["tool_name"] == "Write"),
        "the replay should carry the Write"
    );

    // ---- 3. Switch to Claude and back ----------------------------------------
    eprintln!("codex_real_session: 3a. switch the line to Claude");
    let claude_session = fresh_session_id();
    let claude_seat = send_spawn(
        &mut ws,
        &claude_session,
        &project,
        &line_id,
        "new",
        Some("claude"),
        Some(&codex_seat),
    )
    .await;
    await_state(&mut ws, &claude_seat, "pending").await;
    let claude_turn = run_turn(
        &mut ws,
        &claude_seat,
        &format!(
            "{TURN_TWO} What code word did the assistant reply with in the earlier turn of \
             this conversation? Answer with that word, then on a new line give the new code \
             word {CLAUDE_WORD}. Use no tools."
        ),
    )
    .await;
    assert!(
        claude_turn
            .assistant_text()
            .to_uppercase()
            .contains(CODEX_WORD),
        "Claude did not recall Codex's word: {:?}",
        claude_turn.assistant_text()
    );

    eprintln!("codex_real_session: 3b. switch the line back to Codex");
    let codex_seat = send_spawn(
        &mut ws,
        &codex_thread,
        &project,
        &line_id,
        "resume",
        Some("codex"),
        Some(&claude_seat),
    )
    .await;
    assert_eq!(
        codex_seat, codex_thread,
        "switching back should resume the same Codex thread"
    );
    await_state(&mut ws, &codex_seat, "pending").await;
    let codex_turn = run_turn(
        &mut ws,
        &codex_seat,
        &format!(
            "{TURN_THREE} What was the new code word given in the previous turn of this \
             conversation? Reply with that word only. Run no commands."
        ),
    )
    .await;
    assert!(
        codex_turn
            .assistant_text()
            .to_uppercase()
            .contains(CLAUDE_WORD),
        "Codex did not recall Claude's word: {:?}",
        codex_turn.assistant_text()
    );

    // ---- 4. The line replays each turn once, in order -------------------------
    eprintln!("codex_real_session: 4. replay the line");
    let frames = replay(&mut ws, &codex_seat).await;
    let users = replayed_user_texts(&frames);
    let markers: Vec<&str> = users
        .iter()
        .flat_map(|text| {
            [TURN_ONE, TURN_TWO, TURN_THREE]
                .into_iter()
                .filter(|m| text.contains(m))
                .collect::<Vec<_>>()
        })
        .collect();
    assert_eq!(
        markers,
        vec![TURN_ONE, TURN_TWO, TURN_THREE],
        "the line's replay should open each turn once, in order; user turns were {users:#?}"
    );

    ws.send_close_session(CARD, &codex_seat).await;
}
