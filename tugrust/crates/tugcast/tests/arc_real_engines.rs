//! An arc from its door to *ready to join*, on real Codex and real Claude.
//!
//! # Runtime gating
//!
//! Built only with the `real-claude-tests` feature, and even then a no-op
//! unless `TUG_REAL_ARCS=1`. It needs what `codex_real_session` needs, and
//! `tugtool` built beside `tugcast`, since the stages run it:
//!
//! ```sh
//! cd tugrust
//! bash scripts/compile-tugcode.sh target/debug/tugcode
//! cargo build -p tugcast -p tugtool
//! TUG_REAL_ARCS=1 cargo nextest run -p tugcast --features real-claude-tests \
//!   --test arc_real_engines
//! ```
//!
//! Each arc spends real turns on the developer's own plans, about ten minutes
//! of them, so the work is as small as an arc can be.
//!
//! # What it proves
//!
//! One command is typed on a card and nothing is touched after it. The door
//! writes the documents, the wheel seats every stage, and the arc is offered to
//! join. An approval or a question that reaches the card fails the run, because
//! nobody is there to answer it, and so does a stop. Every ledger is in a scratch
//! dir, which a failed run leaves behind and names, with its `progress.log`.

#![allow(dead_code)]

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

mod common;

use common::{TestTugcast, TestWs, developer_credential_file, fresh_session_id};

const CARD: &str = "card-arc";
/// How often the arc's own record is read.
const LOOK_EVERY: Duration = Duration::from_secs(10);

struct Case {
    engine: &'static str,
    arc: &'static str,
    /// What the user types.
    door: &'static str,
    kind: &'static str,
    /// The stages in the order they are first seated.
    stages: &'static [&'static str],
}

fn enabled() -> bool {
    matches!(
        std::env::var("TUG_REAL_ARCS").as_deref(),
        Ok("1") | Ok("true") | Ok("yes")
    )
}

fn checkout_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../..")
        .canonicalize()
        .expect("checkout root")
}

/// Every place one arc writes, and the environment that points there.
struct Scratch {
    root: PathBuf,
    project: PathBuf,
    env: Vec<(String, String)>,
}

impl Scratch {
    fn new(case: &Case) -> Self {
        let root = tempfile::Builder::new()
            .prefix(&format!("arc-real-{}-{}-", case.engine, case.kind))
            .tempdir()
            .expect("scratch dir")
            .keep()
            .canonicalize()
            .expect("canonical scratch");
        let project = root.join("project");
        std::fs::create_dir_all(project.join(".tugtool")).expect("project dir");
        // An empty home for the shell's own startup files, whose PATH would put
        // the installed app's `tugtool` ahead of this checkout's.
        std::fs::create_dir_all(root.join("zsh")).expect("zsh dir");
        for (path, text) in [
            ("README.md", "# Greeter\n\n`greet.sh` prints a greeting.\n"),
            ("greet.sh", "#!/bin/sh\necho hello\n"),
            (
                "check.sh",
                "#!/bin/sh\nset -e\ntest \"$(sh greet.sh)\" = hello\necho ok\n",
            ),
            (".gitignore", ".tug/\n"),
            (
                ".tugtool/config.toml",
                "[[tugtool.arc.surface]]\nname = \"scripts\"\npaths = [\"README.md\", \"greet.sh\", \"farewell.sh\", \"check.sh\"]\ncheck = [\"sh check.sh\"]\n",
            ),
        ] {
            std::fs::write(project.join(path), text).expect("project file");
        }
        for args in [
            &["init", "-q", "-b", "main"][..],
            &["config", "user.name", "Tug Test"],
            &["config", "user.email", "test@example.com"],
            &["add", "-A"],
            &["commit", "-qm", "Add a greeter"],
        ] {
            let status = Command::new("git")
                .args(args)
                .current_dir(&project)
                .status();
            assert!(status.expect("git").success(), "git {args:?} failed");
        }
        let at = |p: &str| root.join(p).to_string_lossy().into_owned();
        let instance = format!("arc-real-{}-{}", case.engine, case.kind);
        let env = vec![
            ("TUG_DATA_DIR".into(), at("data")),
            (
                "TUG_SESSIONS_DB".into(),
                at(&format!("data/Tug/instances/{instance}/sessions.db")),
            ),
            ("TUG_INSTANCE_ID".into(), instance),
            ("TUG_CHANGES_DB".into(), at("changes.db")),
            ("TUG_SESSION_INDEX_DB".into(), at("session_index.db")),
            ("TUG_SEMANTIC_DB".into(), at("semantic.db")),
            ("TUG_REPORT_GAPS_DB".into(), at("report_gaps.db")),
            ("TUG_PROMPT_HISTORY_DB".into(), at("prompt_history.db")),
            ("TUG_CODEX_ROOT".into(), at("codex")),
            ("ZDOTDIR".into(), at("zsh")),
            (
                "TUG_OPENAI_CREDENTIAL_FILE".into(),
                developer_credential_file().to_string_lossy().into_owned(),
            ),
        ];
        Self { root, project, env }
    }

    async fn tugcast(&self) -> TestTugcast {
        let pairs: Vec<(&str, &str)> = self
            .env
            .iter()
            .map(|(k, v)| (k.as_str(), v.as_str()))
            .collect();
        TestTugcast::spawn_with_env(&checkout_root(), self.root.join("tugbank.db"), None, &pairs)
            .await
    }

    /// `data` of a `tugtool arc … --json` read in the project, or null while
    /// there is nothing to read.
    fn arc(&self, args: &[&str]) -> serde_json::Value {
        let tugtool = Path::new(env!("CARGO_BIN_EXE_tugcast")).with_file_name("tugtool");
        let out = Command::new(tugtool)
            .arg("arc")
            .args(args)
            .arg("--json")
            .current_dir(&self.project)
            .envs(self.env.iter().map(|(k, v)| (k, v)))
            .env_remove("TUG_SESSION_ID")
            .env_remove("TUG_ARC")
            .output()
            .expect("run tugtool");
        serde_json::from_slice::<serde_json::Value>(&out.stdout)
            .map(|v| v["data"].clone())
            .unwrap_or_default()
    }
}

/// The stages a record names, each once per run of it.
fn stages_of(record: &serde_json::Value) -> Vec<String> {
    let mut stages: Vec<String> = record["arc"]["stages"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|s| s["stage"].as_str().map(str::to_owned))
        .collect();
    stages.dedup();
    stages
}

/// Type the door and watch until the arc is offered to join. An arc that never
/// gets there is ended by nextest's own limit for this binary.
async fn run_arc(case: Case) {
    if !enabled() {
        return;
    }
    let scratch = Scratch::new(&case);
    let started = Instant::now();
    let label = format!("{} {}", case.engine, case.kind);
    let log = scratch.root.join("progress.log");
    let say = |what: &str| {
        let line = format!("[{label}] {:>4}s {what}\n", started.elapsed().as_secs());
        eprint!("{line}");
        let file = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&log);
        let _ = file.and_then(|mut f| f.write_all(line.as_bytes()));
    };
    say(&format!("scratch {}", scratch.root.display()));

    let mut tc = scratch.tugcast().await;
    let mut ws = TestWs::connect(tc.port).await;
    let session = fresh_session_id();
    ws.send_control_payload(serde_json::json!({
        "action": "spawn_session",
        "card_id": CARD,
        "tug_session_id": session,
        "project_dir": scratch.project.to_string_lossy(),
        "session_mode": "new",
        "line_id": uuid::Uuid::new_v4().to_string(),
        "engine": case.engine,
        "permission_mode": "default",
    }))
    .await;
    ws.await_control_action("spawn_session_ok", CARD, Duration::from_secs(30))
        .await
        .expect("the session was not seated");
    ws.send_code_input(&session, case.door).await;

    let mut looked = Instant::now();
    let mut seen = Vec::new();
    loop {
        if let Ok(event) = ws.next_code_output(&session, Duration::from_secs(5)).await {
            match event["type"].as_str().unwrap_or_default() {
                "control_request_forward" => {
                    panic!("[{label}] the card was asked, and nobody is there: {event:#}")
                }
                "turn_complete" => say(&format!("a turn ended: {}", event["result"])),
                "error" => say(&format!("error: {event}")),
                _ => {}
            }
        }
        if looked.elapsed() < LOOK_EVERY {
            continue;
        }
        looked = Instant::now();
        let record = scratch.arc(&["record", case.arc]);
        let stages = stages_of(&record);
        if stages != seen {
            say(&format!("stages {stages:?}"));
            seen = stages;
        }
        let stopped = &record["arc"]["stopped"];
        assert!(stopped.is_null(), "[{label}] the arc stopped: {record:#}");
        if record["arc"]["done"] != true {
            continue;
        }
        // The wheel has ended, so what is left of `join_ready` is an audit that
        // stands on the live tips over a clean worktree.
        let status = scratch.arc(&["status", case.arc]);
        assert_eq!(status["stage"], "audited", "[{label}] {status:#}");
        assert_eq!(status["worktree_dirty"], false, "[{label}] {status:#}");
        say("ready to join");
        assert_eq!(record["arc"]["kind"], case.kind);
        assert_eq!(seen, case.stages, "[{label}] the stages it ran");
        let journals = scratch.root.join("codex/journals").is_dir();
        assert_eq!(
            journals,
            case.engine == "codex",
            "[{label}] the engine it ran on"
        );
        assert_eq!(record["arc"]["engine"], case.engine);
        let worktree = status["worktree"]
            .as_str()
            .map(PathBuf::from)
            .expect("the arc has a worktree");
        let run = Command::new("sh")
            .arg("farewell.sh")
            .env_clear()
            .env("PATH", "/usr/bin:/bin")
            .env("HOME", &scratch.root)
            .current_dir(&worktree)
            .output()
            .expect("run farewell.sh");
        assert_eq!(String::from_utf8_lossy(&run.stdout).trim(), "goodbye");
        break;
    }
    ws.send_close_session(CARD, &session).await;
    drop(ws);
    // Waited for, so nothing writes to the scratch dir while it is removed.
    let _ = tc.child.kill().await;
    drop(tc);
    let _ = std::fs::remove_dir_all(&scratch.root);
}

#[tokio::test]
async fn a_plain_arc_on_codex() {
    run_arc(Case {
        engine: "codex",
        arc: "add-farewell",
        door: "/tugplug:arc add-farewell No plan, go straight to implement, in one step: add \
               farewell.sh, which prints goodbye, and a line in check.sh that checks it.",
        kind: "plain",
        stages: &["implement", "audit"],
    })
    .await;
}

#[tokio::test]
async fn a_planned_arc_on_codex() {
    run_arc(Case {
        engine: "codex",
        arc: "add-farewell",
        door: "/tugplug:arc add-farewell Devise a plan first, of one step: add farewell.sh, \
               which prints goodbye, and a line in check.sh that checks it.",
        kind: "planned",
        stages: &["devise", "review", "implement", "audit"],
    })
    .await;
}

#[tokio::test]
async fn a_plain_arc_on_claude() {
    run_arc(Case {
        engine: "claude",
        arc: "add-farewell",
        door: "/tugplug:arc add-farewell No plan, go straight to implement, in one step: add \
               farewell.sh, which prints goodbye, and a line in check.sh that checks it.",
        kind: "plain",
        stages: &["implement", "audit"],
    })
    .await;
}
