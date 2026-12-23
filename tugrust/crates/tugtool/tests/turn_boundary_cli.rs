//! The arc's turn boundary, driven through the real binaries against a
//! stand-in tugcast (W8).
//!
//! The incident this pins: on the wheel machinery's first live run a stage
//! did everything right through the first boundary — `step start 1`, work,
//! `arc commit`, `step done 1` — and then, instead of ending its turn, kept
//! working straight into step 2. The Wheel acts only *between* turns, so an
//! unended turn locks it out of pacing, `/compact`, rotation and the idle
//! clock alike. Both the skill and the wheel's opening prompt commanded the
//! boundary in prose and the stage rolled through both.
//!
//! Two halves, because the answer is two things.
//!
//! **The gate** (`tugtool hook pre-tool-use`) is the behaviour table: arc ×
//! step-closed-this-turn × server age. The one row that denies is the overrun;
//! every other row must leave ordinary work untouched, because a gate that
//! bricks editing on a mixed install or on somebody else's project costs more
//! than the overrun it prevents.
//!
//! **The verb** (`tugtool arc step …`) is the other half: under an arc it
//! ends with the sentence naming what the discipline demands next, off one it
//! stays plain, and either way it announces the gesture on the card and tells
//! the server which turn closed a step.

mod common;
use common::tugtool;
use tugcore::test_fixtures::git::{GitFixture, git};

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;

/// How the stand-in answers `POST /api/session {op:"turn_facts"}`.
#[derive(Clone)]
enum Facts {
    /// An arc stage whose turn has already closed step `n`.
    OnArcClosed(u32),
    /// An arc stage with the turn's step still open.
    OnArcOpen,
    /// An implement stage with its step open, at 65% of its window over a
    /// 60% yield line.
    OnArcOverTheLine,
    /// Bound to no arc at all — an ordinary card.
    OffArc,
    /// An instance older than W8: it does not know the op.
    PredatingTheOp,
}

impl Facts {
    fn body(&self) -> (&'static str, String) {
        match self {
            Facts::OnArcClosed(step) => (
                "200 OK",
                format!(
                    r#"{{"status":"ok","session_id":"seg-1","on_arc":true,"step_closed_this_turn":{step}}}"#
                ),
            ),
            Facts::OnArcOpen => (
                "200 OK",
                r#"{"status":"ok","session_id":"seg-1","on_arc":true,"step_closed_this_turn":null}"#
                    .to_string(),
            ),
            Facts::OnArcOverTheLine => (
                "200 OK",
                r#"{"status":"ok","session_id":"seg-1","on_arc":true,"step_closed_this_turn":null,"context":{"share":0.65,"yield_share":0.6}}"#
                    .to_string(),
            ),
            Facts::OffArc => (
                "200 OK",
                r#"{"status":"ok","session_id":"seg-1","on_arc":false,"step_closed_this_turn":3}"#
                    .to_string(),
            ),
            Facts::PredatingTheOp => (
                "400 Bad Request",
                r#"{"status":"error","message":"unknown op 'turn_facts'"}"#.to_string(),
            ),
        }
    }
}

/// A stand-in tugcast that answers `turn_facts` as `facts` says and everything
/// else with a bare ok, handing every request body back over a channel.
fn fake_tugcast(facts: Facts) -> (u16, mpsc::Receiver<serde_json::Value>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut length = 0usize;
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap_or(0) == 0 {
                    break;
                }
                if let Some(value) = line
                    .to_ascii_lowercase()
                    .strip_prefix("content-length:")
                    .and_then(|v| v.trim().parse::<usize>().ok())
                {
                    length = value;
                }
                if line == "\r\n" || line == "\n" {
                    break;
                }
            }
            let mut body = vec![0u8; length];
            let _ = reader.read_exact(&mut body);
            let mut status = "200 OK";
            let mut payload = r#"{"status":"ok"}"#.to_string();
            if let Ok(value) = serde_json::from_slice::<serde_json::Value>(&body) {
                if value.get("op").and_then(|o| o.as_str()) == Some("turn_facts") {
                    let (s, b) = facts.body();
                    status = s;
                    payload = b;
                }
                let _ = tx.send(value);
            }
            let _ = write!(
                stream,
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                payload.len()
            );
            let _ = stream.write_all(payload.as_bytes());
            let _ = stream.flush();
        }
    });
    (port, rx)
}

/// Write an instance registry naming `port`, under `tmp` (the child's
/// `$TMPDIR`). The pid is this test's own, so the liveness filter keeps it.
fn register_fake_instance(tmp: &Path, port: u16) {
    let registry = serde_json::json!({
        "version": 1,
        "instances": [{
            "instance_id": "debug-test",
            "profile": "debug",
            "branch": "main",
            "bundle_id": "com.example.test",
            "bundle_path": tmp.join("Tug.app"),
            "pid": std::process::id(),
            "host_pid": 0,
            "tugcast_port": port,
            "vite_port": 0,
            "tmux_session": "cc-debug-test",
            "data_dir": tmp.join("data"),
            "started_at": "2026-08-13T00:00:00Z",
        }],
    });
    std::fs::write(
        tmp.join("tug-instances.json"),
        serde_json::to_vec(&registry).unwrap(),
    )
    .unwrap();
}

fn hook(tmp: &Path) -> Command {
    let mut cmd = tugtool();
    cmd.env("TMPDIR", tmp);
    cmd.env("TUG_DATA_DIR", tmp.join("state"));
    // The gate's cheap pre-filter: a card that was not spawned into an arc
    // is not asked about at all. Every test below that expects a round trip
    // is an arc stage, and the one that does not clears this.
    cmd.env("TUG_ARC", "demo");
    cmd.args(["hook", "pre-tool-use"]);
    cmd
}

/// Run the hook over one payload and return what it printed.
fn decide(cmd: &mut Command, payload: serde_json::Value) -> String {
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .as_mut()
        .unwrap()
        .write_all(serde_json::to_string(&payload).unwrap().as_bytes())
        .unwrap();
    let out = child.wait_with_output().unwrap();
    assert!(
        out.status.success(),
        "the hook always exits 0 — a crashed gate would block work: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).into_owned()
}

/// The decision, or `None` for the empty stdout that means "no opinion".
fn verdict(stdout: &str) -> Option<(String, String)> {
    let value: serde_json::Value = serde_json::from_str(stdout.trim()).ok()?;
    let specific = value.get("hookSpecificOutput")?;
    Some((
        specific["permissionDecision"].as_str()?.to_string(),
        specific["permissionDecisionReason"]
            .as_str()
            .unwrap_or_default()
            .to_string(),
    ))
}

fn edit_of(cwd: &Path) -> serde_json::Value {
    serde_json::json!({
        "tool_name": "Edit",
        "tool_input": { "file_path": "src/deck-manager.ts", "old_string": "a", "new_string": "b" },
        "cwd": cwd.to_string_lossy(),
    })
}

// ── The row that denies ─────────────────────────────────────────────────────

#[test]
fn a_stage_that_closed_a_step_this_turn_cannot_edit_again() {
    let tmp = tempfile::tempdir().unwrap();
    let tmp = tmp.path().canonicalize().unwrap();
    let (port, _requests) = fake_tugcast(Facts::OnArcClosed(1));
    register_fake_instance(&tmp, port);

    let mut cmd = hook(&tmp);
    cmd.env("TUG_SESSION_ID", "seg-1");
    let (decision, reason) = verdict(&decide(&mut cmd, edit_of(&tmp))).expect("a decision");

    assert_eq!(decision, "deny");
    assert!(
        reason.contains("step 1 closed this turn — end the turn; the arc prompts the next step"),
        "the refusal names the gesture and the way out: {reason}"
    );
}

/// A Codex stage's hook is Codex's own child, with `TUG_SESSION_ID` and
/// `TUG_ARC` in its environment as a Claude stage's has. The payload names
/// Codex's own ids, which are never what the instance is asked about.
#[test]
fn a_codex_stage_that_closed_a_step_cannot_patch_again() {
    let tmp = tempfile::tempdir().unwrap();
    let tmp = tmp.path().canonicalize().unwrap();
    let (port, requests) = fake_tugcast(Facts::OnArcClosed(1));
    register_fake_instance(&tmp, port);

    let mut cmd = hook(&tmp);
    cmd.env("TUG_SESSION_ID", "the-thread");
    let payload = serde_json::json!({
        "session_id": "codex-names-its-own",
        "tool_name": "apply_patch",
        "tool_input": {
            "command": "*** Begin Patch\n*** Update File: src/a.ts\n@@\n-a\n+b\n*** End Patch",
        },
        "cwd": tmp.to_string_lossy(),
    });
    let (decision, reason) = verdict(&decide(&mut cmd, payload)).expect("a decision");

    assert_eq!(decision, "deny", "{reason}");
    assert!(reason.contains("step 1 closed this turn"), "{reason}");
    let asked = requests
        .recv_timeout(std::time::Duration::from_secs(10))
        .unwrap();
    assert_eq!(asked["op"], "turn_facts");
    assert_eq!(asked["tug_session_id"], "the-thread");
}

#[test]
fn and_cannot_open_the_next_step_either() {
    let tmp = tempfile::tempdir().unwrap();
    let tmp = tmp.path().canonicalize().unwrap();
    let (port, _requests) = fake_tugcast(Facts::OnArcClosed(2));
    register_fake_instance(&tmp, port);

    let mut cmd = hook(&tmp);
    cmd.env("TUG_SESSION_ID", "seg-1");
    let payload = serde_json::json!({
        "tool_name": "Bash",
        "tool_input": { "command": "tugtool arc step demo start 3 --through 7" },
        "cwd": tmp.to_string_lossy(),
    });
    let (decision, reason) = verdict(&decide(&mut cmd, payload)).expect("a decision");

    assert_eq!(decision, "deny", "{reason}");
    assert!(reason.contains("Opening the next step"), "{reason}");
}

#[test]
fn but_the_reads_and_the_ledger_verbs_are_untouched() {
    let tmp = tempfile::tempdir().unwrap();
    let tmp = tmp.path().canonicalize().unwrap();
    let (port, _requests) = fake_tugcast(Facts::OnArcClosed(1));
    register_fake_instance(&tmp, port);

    for payload in [
        serde_json::json!({
            "tool_name": "Read",
            "tool_input": { "file_path": "/anywhere/a.rs" },
            "cwd": tmp.to_string_lossy(),
        }),
        serde_json::json!({
            "tool_name": "Bash",
            "tool_input": { "command": "tugtool arc status demo" },
            "cwd": tmp.to_string_lossy(),
        }),
        serde_json::json!({
            "tool_name": "Bash",
            "tool_input": { "command": "tugtool arc doctor demo" },
            "cwd": tmp.to_string_lossy(),
        }),
        serde_json::json!({
            "tool_name": "Bash",
            "tool_input": { "command": "tugtool draft set --json" },
            "cwd": tmp.to_string_lossy(),
        }),
    ] {
        let mut cmd = hook(&tmp);
        cmd.env("TUG_SESSION_ID", "seg-1");
        let stdout = decide(&mut cmd, payload.clone());
        let decision = verdict(&stdout).map(|(d, _)| d);
        assert_ne!(
            decision.as_deref(),
            Some("deny"),
            "a closed boundary refuses the next step's work, not the report of \
             the last one's: {payload}"
        );
    }
}

// ── The rows that must not ──────────────────────────────────────────────────

#[test]
fn the_same_session_with_the_step_still_open_edits_freely() {
    let tmp = tempfile::tempdir().unwrap();
    let tmp = tmp.path().canonicalize().unwrap();
    let (port, _requests) = fake_tugcast(Facts::OnArcOpen);
    register_fake_instance(&tmp, port);

    let mut cmd = hook(&tmp);
    cmd.env("TUG_SESSION_ID", "seg-1");
    let stdout = decide(&mut cmd, edit_of(&tmp));
    assert_eq!(verdict(&stdout).map(|(d, _)| d), None, "{stdout}");
}

/// The yield line ([B03]): a stage over the line is told on a call the
/// boundary never asks about — a read — and the call itself is left alone.
#[test]
fn a_stage_over_the_yield_line_is_told_on_every_call() {
    let tmp = tempfile::tempdir().unwrap();
    let tmp = tmp.path().canonicalize().unwrap();
    let (port, _requests) = fake_tugcast(Facts::OnArcOverTheLine);
    register_fake_instance(&tmp, port);

    for payload in [
        serde_json::json!({
            "tool_name": "Read",
            "tool_input": { "file_path": "README.md" },
            "cwd": tmp.to_string_lossy(),
        }),
        edit_of(&tmp),
    ] {
        let mut cmd = hook(&tmp);
        cmd.env("TUG_SESSION_ID", "seg-1");
        let stdout = decide(&mut cmd, payload);
        assert_eq!(verdict(&stdout), None, "no decision rides it: {stdout}");
        let value: serde_json::Value = serde_json::from_str(stdout.trim()).unwrap();
        let context = value["hookSpecificOutput"]["additionalContext"]
            .as_str()
            .unwrap_or_default();
        assert!(
            context.contains("65% of its window")
                && context.contains("tugtool arc commit demo --message \"yield: "),
            "{stdout}"
        );
    }
}

#[test]
fn a_card_on_no_arc_is_never_paced() {
    // The server answers with a closed step *and* `on_arc: false` — a shape
    // the machine will not produce, spelled here so the gate's own reading of
    // "under an arc" is what is being asserted rather than the server's.
    let tmp = tempfile::tempdir().unwrap();
    let tmp = tmp.path().canonicalize().unwrap();
    let (port, _requests) = fake_tugcast(Facts::OffArc);
    register_fake_instance(&tmp, port);

    let mut cmd = hook(&tmp);
    cmd.env("TUG_SESSION_ID", "seg-1");
    let stdout = decide(&mut cmd, edit_of(&tmp));
    assert_eq!(verdict(&stdout).map(|(d, _)| d), None, "{stdout}");
}

#[test]
fn an_old_server_degrades_open_and_is_not_even_asked_twice() {
    let tmp = tempfile::tempdir().unwrap();
    let tmp = tmp.path().canonicalize().unwrap();
    let (port, requests) = fake_tugcast(Facts::PredatingTheOp);
    register_fake_instance(&tmp, port);

    let mut cmd = hook(&tmp);
    cmd.env("TUG_SESSION_ID", "seg-1");
    let stdout = decide(&mut cmd, edit_of(&tmp));

    // Whatever it printed, it did not deny: a gate that bricked editing on a
    // mixed install would cost more than the overrun it prevents.
    assert_ne!(
        verdict(&stdout).map(|(d, _)| d).as_deref(),
        Some("deny"),
        "{stdout}"
    );
    let asked = requests
        .recv_timeout(std::time::Duration::from_secs(10))
        .unwrap();
    assert_eq!(asked["op"], "turn_facts");
}

#[test]
fn a_foreign_project_with_no_calling_session_asks_nothing_at_all() {
    let tmp = tempfile::tempdir().unwrap();
    let tmp = tmp.path().canonicalize().unwrap();
    let (port, requests) = fake_tugcast(Facts::OnArcClosed(1));
    register_fake_instance(&tmp, port);

    // The standalone contract: `Tug.app` ships this hook to people whose
    // projects have nothing to do with an arc. No `TUG_SESSION_ID` means
    // there is no calling session to ask about, and the gate must not so much
    // as open a socket.
    let mut cmd = hook(&tmp);
    cmd.env_remove("TUG_SESSION_ID");
    let stdout = decide(&mut cmd, edit_of(&tmp));

    assert_eq!(verdict(&stdout).map(|(d, _)| d), None, "{stdout}");
    assert!(
        requests
            .recv_timeout(std::time::Duration::from_millis(500))
            .is_err(),
        "a project with no arc running is not a thing to ask about",
    );
}

#[test]
fn a_card_never_spawned_into_an_arc_opens_no_socket() {
    let tmp = tempfile::tempdir().unwrap();
    let tmp = tmp.path().canonicalize().unwrap();
    let (port, requests) = fake_tugcast(Facts::OnArcClosed(1));
    register_fake_instance(&tmp, port);

    // Without this filter every edit on every Session card would pay a
    // localhost round trip to be told that nothing is being paced.
    let mut cmd = hook(&tmp);
    cmd.env_remove("TUG_ARC");
    cmd.env("TUG_SESSION_ID", "seg-1");
    let stdout = decide(&mut cmd, edit_of(&tmp));

    assert_eq!(verdict(&stdout).map(|(d, _)| d), None, "{stdout}");
    assert!(
        requests
            .recv_timeout(std::time::Duration::from_millis(500))
            .is_err(),
        "an ordinary card is not an arc stage, and is not asked about",
    );
}

#[test]
fn no_instance_running_at_all_denies_nothing() {
    let tmp = tempfile::tempdir().unwrap();
    let tmp = tmp.path().canonicalize().unwrap();
    // No registry written: nothing to walk.
    let mut cmd = hook(&tmp);
    cmd.env("TUG_SESSION_ID", "seg-1");
    let stdout = decide(&mut cmd, edit_of(&tmp));
    assert_eq!(verdict(&stdout).map(|(d, _)| d), None, "{stdout}");
}

// ── The verb's own voice, and what it tells the server ──────────────────────

fn tug(tmp: &Path, root: &Path) -> Command {
    let mut cmd = tugtool();
    cmd.current_dir(root);
    cmd.env("TMPDIR", tmp);
    cmd.env("TUG_DATA_DIR", tmp.join("state"));
    cmd.env("TUG_SESSION_ID", "seg-1");
    cmd
}

/// A checkout holding an arc named `demo` with a two-row ledger.
fn repo_with_a_two_step_plan(root: &Path) {
    GitFixture::init(root);
    std::fs::create_dir_all(root.join(".tugtool")).unwrap();
    std::fs::write(root.join(".tugtool/config.toml"), "").unwrap();
    std::fs::write(root.join("a.txt"), "base\n").unwrap();
    git(root, &["add", "-A"]);
    git(root, &["commit", "-m", "base"]);
}

fn write_plan(root: &Path) {
    let dir = root.join(".tug/arcs/demo");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("plan.md"),
        "## A plan {#a-plan}\n\n### Execution Steps {#execution-steps}\n\n\
         #### Step Status Ledger {#step-status-ledger}\n\n\
         | Step | Title | Status | Commit |\n|---|---|---|---|\n\
         | #step-1 | The first step | pending | — |\n\
         | #step-2 | The second step | pending | — |\n\n\
         #### Step 1: The first step {#step-1}\n\nBody.\n\n\
         #### Step 2: The second step {#step-2}\n\nBody.\n",
    )
    .unwrap();
}

fn run(cmd: &mut Command, args: &[&str]) -> (bool, String) {
    let out = cmd.args(args).output().unwrap();
    (
        out.status.success(),
        format!(
            "{}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        ),
    )
}

#[test]
fn a_step_verb_speaks_the_boundary_only_under_an_arc() {
    let tmp = tempfile::tempdir().unwrap();
    let tmp = tmp.path().canonicalize().unwrap();
    let repo = tempfile::tempdir().unwrap();
    let root = repo.path().canonicalize().unwrap();
    let (port, requests) = fake_tugcast(Facts::OnArcOpen);
    register_fake_instance(&tmp, port);
    repo_with_a_two_step_plan(&root);

    let (ok, out) = run(&mut tug(&tmp, &root), &["arc", "create", "demo"]);
    assert!(ok, "{out}");
    write_plan(&root);

    // Off an arc, the read-out is plain: a person at a terminal moving their
    // own ledger needs no marching orders.
    let (ok, out) = run(
        &mut tug(&tmp, &root),
        &["arc", "step", "demo", "start", "1", "--through", "2"],
    );
    assert!(ok, "{out}");
    assert!(out.contains("Step 1/2 of"), "{out}");
    assert!(
        !out.contains("This turn closes"),
        "no arc is running, so nothing is being paced: {out}"
    );

    // Under one, every step verb ends with what the discipline demands next.
    let (ok, out) = run(&mut tug(&tmp, &root), &["arc", "run", "demo"]);
    assert!(ok, "{out}");

    let (ok, out) = run(&mut tug(&tmp, &root), &["arc", "step", "demo", "done", "1"]);
    assert!(ok, "{out}");
    assert!(
        out.contains("Step 1 closed. End your turn now — the arc prompts Step 2."),
        "the close names the boundary and what comes after it: {out}"
    );

    let (ok, out) = run(
        &mut tug(&tmp, &root),
        &["arc", "step", "demo", "start", "2", "--through", "2"],
    );
    assert!(ok, "{out}");
    assert!(
        out.contains("Step 2 open. This turn closes step 2 and nothing else."),
        "and an open says what the turn is for: {out}"
    );

    let (ok, out) = run(&mut tug(&tmp, &root), &["arc", "step", "demo", "done", "2"]);
    assert!(ok, "{out}");
    assert!(
        out.contains("Step 2 closed. End your turn now — the arc takes the run from here."),
        "the run's last step names no next one: {out}"
    );

    // The run told the server which turns closed a step — the timely half of
    // the boundary gate. The card's own lines are **not** here and must not
    // be: they are derived from the arc log by the server's observer, so no
    // verb posts one and a fixture watching the wire sees none.
    let mut closes = Vec::new();
    let mut posted_ops = Vec::new();
    while let Ok(body) = requests.recv_timeout(std::time::Duration::from_millis(500)) {
        let op = body
            .get("op")
            .and_then(|o| o.as_str())
            .unwrap_or_default()
            .to_string();
        if op == "step_closed" {
            closes.push(body["step"].as_u64().unwrap_or_default());
        }
        posted_ops.push(op);
    }
    assert_eq!(
        closes,
        vec![1, 2],
        "each close is reported against the turn that made it",
    );
    assert!(
        !posted_ops.iter().any(|op| op == "note"),
        "an announcement a caller posts is a second fallible write and an act a \
         caller can omit — the record is the source: {posted_ops:?}",
    );

    // And the record the observer reads carries every gesture, which is what
    // makes the card's view of the run unforgettable rather than well-behaved.
    //
    // Found by walking rather than by `project_state_dir`: that path is
    // derived from *this* process's `TUG_DATA_DIR`, and the log belongs to the
    // child's.
    let log = std::fs::read_to_string(find_arc_log(&tmp.join("state")).expect("an arc log"))
        .expect("a readable arc log");
    for marker in ["created", "run-through", "step-start", "step-done"] {
        assert!(
            log.lines().any(|line| {
                tugarc_core::log::split_log_line(line)
                    .is_some_and(|(_, arc, m, _)| arc == "demo" && m == marker)
            }),
            "the record is missing a {marker} line:\n{log}"
        );
    }
}

/// The one `arc-log.md` under a scratch data dir, whose project slug is the
/// child's to derive rather than this process's.
fn find_arc_log(state: &Path) -> Option<PathBuf> {
    for entry in std::fs::read_dir(state).ok()? {
        let path = entry.ok()?.path();
        if path.is_dir() {
            if let Some(found) = find_arc_log(&path) {
                return Some(found);
            }
        } else if path
            .file_name()
            .is_some_and(|n| n == tugtool_core::paths::ARC_LOG)
        {
            return Some(path);
        }
    }
    None
}
