//! `tugtool report`, driven through the real binary against a stand-in
//! tugcast.
//!
//! What is pinned is the telemetry contract: the report reaches the instance
//! as the `report` op with every field, and in every other case — no
//! calling session, an instance that never answers, an instance too old to
//! know the op — the verb is silent and exits 0, quickly. A recipe that
//! reports must never be slowed or failed by reporting.

mod common;
use common::tugtool;

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::path::Path;
use std::process::Command;
use std::sync::mpsc;
use std::time::Duration;

/// How the stand-in answers.
#[derive(Clone, Copy)]
enum Answer {
    /// `ok`, attached to a block.
    Ok,
    /// Accepts the connection, reads the request, and never answers.
    Never,
    /// An instance older than the op.
    UnknownOp,
}

/// A stand-in tugcast answering as `answer` says, handing every request
/// body back over a channel.
fn fake_tugcast(answer: Answer) -> (u16, mpsc::Receiver<serde_json::Value>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut held = Vec::new();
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
            if let Ok(value) = serde_json::from_slice::<serde_json::Value>(&body) {
                let _ = tx.send(value);
            }
            let (status, payload) = match answer {
                Answer::Ok => (
                    "200 OK",
                    r#"{"status":"ok","session_id":"seg-1","attached":"block","tool_use_id":"toolu_X"}"#,
                ),
                Answer::UnknownOp => (
                    "400 Bad Request",
                    r#"{"status":"error","message":"unknown op 'report'"}"#,
                ),
                Answer::Never => {
                    held.push(stream);
                    continue;
                }
            };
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

/// Write an instance registry naming `port` under `tmp` (the child's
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

/// `tugtool report` isolated to `tmp`'s registry, with no inherited session
/// or tool-use id — each test says which it has — and no surface a verify
/// runs it under, which would add `under_unit` to every report it sends.
fn report(tmp: &Path) -> Command {
    let mut cmd = tugtool();
    cmd.env("TMPDIR", tmp);
    cmd.env("TUG_DATA_DIR", tmp.join("state"));
    cmd.env_remove("TUG_SESSION_ID");
    cmd.env_remove(tugarc_core::surfaces::REPORT_UNDER_ENV);
    cmd.env("TUG_TOOL_USE_ID", "");
    cmd.env("CLAUDE_CODE_TOOL_USE_ID", "");
    cmd.current_dir(tmp);
    cmd.arg("report");
    cmd
}

/// Run it, and assert the contract every case shares: exit 0, nothing said.
fn silent(cmd: &mut Command) {
    let out = cmd.output().unwrap();
    assert_eq!(out.status.code(), Some(0), "report always exits 0");
    assert!(
        out.stdout.is_empty() && out.stderr.is_empty(),
        "report never prints: {:?} / {:?}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
}

fn scratch() -> (tempfile::TempDir, std::path::PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().canonicalize().unwrap();
    (dir, path)
}

#[test]
fn a_report_reaches_the_instance_with_every_field() {
    let (_dir, tmp) = scratch();
    let (port, requests) = fake_tugcast(Answer::Ok);
    register_fake_instance(&tmp, port);

    silent(report(&tmp).env("TUG_SESSION_ID", "seg-0").args([
        "count",
        "--label",
        "app-test",
        "--done",
        "7",
        "--total",
        "20",
        "--needle",
        "just app-test",
        "at0603 PASS",
    ]));

    let body = requests.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(
        body,
        serde_json::json!({
            "op": "report",
            "tug_session_id": "seg-0",
            "label": "app-test",
            "text": "at0603 PASS",
            "done": 7,
            "total": 20,
            "needles": ["just app-test"],
            "shape": "amount",
        })
    );
}

#[test]
fn a_tool_use_id_in_the_environment_rides_the_report() {
    let (_dir, tmp) = scratch();
    let (port, requests) = fake_tugcast(Answer::Ok);
    register_fake_instance(&tmp, port);

    silent(
        report(&tmp)
            .env("TUG_SESSION_ID", "seg-0")
            .env("TUG_TOOL_USE_ID", "toolu_X")
            .args(["count", "compiling tugcast"]),
    );

    let body = requests.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(body["tool_use_id"], "toolu_X");
}

/// A plain terminal, a fixture, a foreign project: nobody to report to, so
/// nothing is sent and nothing is waited on.
///
/// The stand-in records every request it is sent, so "nothing is sent" is
/// read off it rather than off the verb's wall time.
#[test]
fn with_no_calling_session_nothing_is_sent() {
    let (_dir, tmp) = scratch();
    let (port, requests) = fake_tugcast(Answer::Never);
    register_fake_instance(&tmp, port);

    silent(report(&tmp).args(["count", "compiling tugcast"]));
    assert!(
        requests.recv_timeout(Duration::from_millis(200)).is_err(),
        "the stand-in saw a request"
    );
}

#[test]
fn an_instance_that_never_answers_cannot_stall_the_reporter() {
    let (_dir, tmp) = scratch();
    let (port, _requests) = fake_tugcast(Answer::Never);
    register_fake_instance(&tmp, port);

    silent(
        report(&tmp)
            .env("TUG_SESSION_ID", "seg-0")
            .args(["count", "compiling tugcast"]),
    );
}

#[test]
fn an_instance_too_old_to_know_the_op_is_shrugged_off() {
    let (_dir, tmp) = scratch();
    let (port, requests) = fake_tugcast(Answer::UnknownOp);
    register_fake_instance(&tmp, port);

    silent(
        report(&tmp)
            .env("TUG_SESSION_ID", "seg-0")
            .args(["count", "compiling tugcast"]),
    );
    assert_eq!(
        requests.recv_timeout(Duration::from_secs(5)).unwrap()["op"],
        "report"
    );
}

/// `build-app`'s phase calls, as the recipe makes them, against a stand-in
/// instance: one line per phase, and the verb posts the whole run as phase
/// rows each time — what the recipe's own JSON builder used to send.
#[test]
fn build_app_phase_calls_post_the_run_as_phase_rows() {
    let (_dir, tmp) = scratch();
    let (port, requests) = fake_tugcast(Answer::Ok);
    register_fake_instance(&tmp, port);
    let phases = ["Rust debug binaries", "tugdeck build", "re-sign"];
    let phase = |n: usize| {
        let name = phases.get(n).copied().unwrap_or("built");
        let mut cmd = report(&tmp);
        cmd.env("TUG_SESSION_ID", "seg-0")
            .args(["phase", "build-app", &n.to_string(), name, "--of"])
            .args(phases)
            .args(["--needle", "just build-app", "--needle", "just app-test"]);
        silent(&mut cmd);
        requests.recv_timeout(Duration::from_secs(5)).unwrap()
    };

    let body = phase(0);
    assert_eq!(body["op"], "report");
    assert_eq!(body["label"], "build-app");
    assert_eq!(body["unit"], "phase");
    assert_eq!(body["shape"], "stages");
    assert_eq!(body["text"], "Rust debug binaries");
    assert_eq!(
        (body["done"].as_u64(), body["total"].as_u64()),
        (Some(0), Some(3))
    );
    assert_eq!(
        body["needles"],
        serde_json::json!(["just build-app", "just app-test"])
    );
    let units = body["units"].as_array().unwrap();
    assert_eq!(units.len(), 3);
    assert_eq!(units[0]["status"], "running");
    assert!(units[0]["started_at_ms"].as_i64().unwrap() > 0);
    assert_eq!(
        units[1],
        serde_json::json!({"name": "tugdeck build", "status": "pending", "index": 1})
    );

    let body = phase(1);
    let units = body["units"].as_array().unwrap();
    assert_eq!(body["done"], 1);
    assert_eq!(units[0]["status"], "pass");
    assert!(units[0]["secs"].is_number(), "{units:?}");
    assert_eq!(units[1]["status"], "running");
    assert_eq!(units[2]["status"], "pending");

    let body = phase(3);
    assert_eq!(body["text"], "built");
    assert_eq!(body["done"], 3);
    let statuses: Vec<&str> = body["units"]
        .as_array()
        .unwrap()
        .iter()
        .map(|u| u["status"].as_str().unwrap())
        .collect();
    assert_eq!(statuses, ["pass", "pass", "pass"]);

    // The recipe run again under the same label starts a fresh run.
    let body = phase(0);
    assert_eq!(body["done"], 0);
    assert_eq!(body["units"][1]["status"], "pending");
}

/// A loop over items, as a shell script writes it: one `report unit` line
/// per move, and every call posts the whole run as rows.
#[test]
fn a_unit_loop_posts_the_run_as_rows_on_every_call() {
    let (_dir, tmp) = scratch();
    let (port, requests) = fake_tugcast(Answer::Ok);
    register_fake_instance(&tmp, port);
    let call = |args: &[&str]| {
        let mut cmd = report(&tmp);
        cmd.env("TUG_SESSION_ID", "seg-0").arg("unit").args(args);
        silent(&mut cmd);
        requests.recv_timeout(Duration::from_secs(5)).unwrap()
    };

    let body = call(&[
        "plan",
        "checks",
        "--unit",
        "file",
        "--jobs",
        "2",
        "--needle",
        "make check",
        "--medians",
        "4",
        "-",
        "--of",
        "a.sh",
        "b.sh",
    ]);
    assert_eq!(body["op"], "report");
    assert_eq!(body["label"], "checks");
    assert_eq!(body["text"], "2 files");
    assert_eq!(body["unit"], "file");
    assert_eq!(body["jobs"], 2);
    assert_eq!(body["needles"], serde_json::json!(["make check"]));
    assert_eq!(
        (
            body["done"].as_u64(),
            body["total"].as_u64(),
            body["failures"].as_u64()
        ),
        (Some(0), Some(2), Some(0))
    );
    assert_eq!(
        body["units"],
        serde_json::json!([
            {"name": "a.sh", "status": "pending", "index": 0, "median": 4.0},
            {"name": "b.sh", "status": "pending", "index": 1},
        ])
    );

    let body = call(&["start", "checks", "a.sh"]);
    assert_eq!(body["text"], "a.sh started");
    assert_eq!(body["units"][0]["status"], "running");
    assert!(body["units"][0]["started_at_ms"].as_i64().unwrap() > 0);
    assert_eq!(body["units"][0]["median"], 4.0);

    let body = call(&[
        "done",
        "checks",
        "a.sh",
        "fail",
        "--secs",
        "3",
        "--passed",
        "1",
        "--total",
        "2",
        "--title",
        "b breaks",
        "--message",
        "expected 1",
    ]);
    assert_eq!(body["text"], "a.sh FAIL (1/2) 3s");
    assert_eq!(
        (body["done"].as_u64(), body["failures"].as_u64()),
        (Some(1), Some(1))
    );
    let row = &body["units"][0];
    assert_eq!(row["status"], "fail");
    assert_eq!(
        (row["passed"].as_u64(), row["total"].as_u64()),
        (Some(1), Some(2))
    );
    assert_eq!(row["secs"], 3);
    assert_eq!(row["title"], "b breaks");
    assert_eq!(row["message"], "expected 1");
    assert_eq!(body["units"][1]["status"], "pending");

    let body = call(&["finish", "checks", "1 failed"]);
    assert_eq!(body["text"], "1 failed");
    assert_eq!(body["unit"], "file");
    assert_eq!(body["jobs"], 2);
    assert_eq!(body["needles"], serde_json::json!(["make check"]));
    assert_eq!(
        (
            body["done"].as_u64(),
            body["total"].as_u64(),
            body["failures"].as_u64()
        ),
        (Some(1), Some(2), Some(1))
    );
    assert_eq!(body["units"].as_array().unwrap().len(), 2);
}

/// A plan that lists a name twice draws two cells, and each fills once: a
/// repeated item is not one cell written twice beside one that never fills.
#[test]
fn a_unit_loop_with_a_repeated_item_posts_a_row_per_copy() {
    let (_dir, tmp) = scratch();
    let (port, requests) = fake_tugcast(Answer::Ok);
    register_fake_instance(&tmp, port);
    let call = |args: &[&str]| {
        let mut cmd = report(&tmp);
        cmd.env("TUG_SESSION_ID", "seg-0").arg("unit").args(args);
        silent(&mut cmd);
        requests.recv_timeout(Duration::from_secs(5)).unwrap()
    };

    let mut earlier = vec![call(&[
        "plan", "checks", "--unit", "file", "--of", "a", "a", "b",
    ])];
    for (name, status) in [("a", "pass"), ("a", "fail"), ("b", "pass")] {
        earlier.push(call(&["start", "checks", name]));
        earlier.push(call(&["done", "checks", name, status]));
    }
    let body = call(&["finish", "checks"]);
    // Only the finish says the run is over.
    assert_eq!(body["finished"], true);
    assert!(earlier.iter().all(|b| b.get("finished").is_none()));
    let rows = body["units"].as_array().unwrap();
    let cells: Vec<(u64, &str, &str)> = rows
        .iter()
        .map(|r| {
            (
                r["index"].as_u64().unwrap(),
                r["name"].as_str().unwrap(),
                r["status"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        cells,
        [(0, "a", "pass"), (1, "a #2", "fail"), (2, "b", "pass")]
    );
    assert_eq!(
        (
            body["done"].as_u64(),
            body["total"].as_u64(),
            body["failures"].as_u64()
        ),
        (Some(3), Some(3), Some(1))
    );
    // Every call of one plan's run names the same run.
    let run_id = body["run_id"].as_str().unwrap().to_string();
    assert!(earlier.iter().all(|b| b["run_id"] == run_id.as_str()));
}

/// A second `plan` under a label is a second run: its posts carry a run id of
/// their own, and the first run's state is left where it was, so nothing the
/// second run reports can rewrite a row the first one landed.
#[test]
fn a_second_plan_under_one_label_is_a_second_run() {
    let (_dir, tmp) = scratch();
    let (port, requests) = fake_tugcast(Answer::Ok);
    register_fake_instance(&tmp, port);
    let call = |args: &[&str]| {
        let mut cmd = report(&tmp);
        cmd.env("TUG_SESSION_ID", "seg-0").arg("unit").args(args);
        silent(&mut cmd);
        requests.recv_timeout(Duration::from_secs(5)).unwrap()
    };

    let first = call(&["plan", "checks", "--of", "a"]);
    call(&["start", "checks", "a"]);
    let landed = call(&["done", "checks", "a", "pass"]);
    let second = call(&["plan", "checks", "--of", "a"]);
    let first_id = first["run_id"].as_str().unwrap();
    let second_id = second["run_id"].as_str().unwrap();
    assert_eq!(landed["run_id"], first_id);
    assert_ne!(first_id, second_id);
    assert_eq!(second["units"][0]["status"], "pending");

    let labels: Vec<_> = std::fs::read_dir(tmp.join("tug-report-unit"))
        .unwrap()
        .flatten()
        .map(|e| e.path())
        .collect();
    assert_eq!(labels.len(), 1, "one directory per label");
    assert!(
        labels[0]
            .join(first_id)
            .join("units")
            .join("0.json")
            .is_file(),
        "the first run's landed row is still on disk"
    );
    assert_eq!(
        std::fs::read_to_string(labels[0].join("current")).unwrap(),
        second_id
    );
}

/// A loop that starts an item before it can list them all (a build, then
/// the items the build lists) plans after that start. The plan takes over
/// the run its own call began, so the early item is the plan's cell and the
/// block draws one run, not an orphan left running beside the real one. A
/// plan from another call never takes a run over.
#[test]
fn a_plan_after_an_early_start_in_one_call_is_one_run() {
    let (_dir, tmp) = scratch();
    let (port, requests) = fake_tugcast(Answer::Ok);
    register_fake_instance(&tmp, port);
    let call = |tool_use: &str, args: &[&str]| {
        let mut cmd = report(&tmp);
        cmd.env("TUG_SESSION_ID", "seg-0")
            .env("TUG_TOOL_USE_ID", tool_use)
            .arg("unit")
            .args(args);
        silent(&mut cmd);
        requests.recv_timeout(Duration::from_secs(5)).unwrap()
    };

    let early = call("toolu_A", &["start", "looks", "build"]);
    let planned = call(
        "toolu_A",
        &[
            "plan", "looks", "--unit", "picture", "--of", "build", "a", "b",
        ],
    );
    assert_eq!(
        planned["run_id"], early["run_id"],
        "the plan took the run over"
    );
    assert_eq!(planned["unit"], "picture");
    assert_eq!(planned["shape"], "items");
    let units = planned["units"].as_array().unwrap();
    assert_eq!(units.len(), 3);
    assert_eq!(
        (units[0]["name"].clone(), units[0]["status"].clone()),
        ("build".into(), "running".into())
    );
    let landed = call("toolu_A", &["done", "looks", "build", "pass"]);
    assert_eq!(landed["run_id"], early["run_id"]);
    assert_eq!(landed["units"][0]["status"], "pass");

    // The next call's early start does not land in this call's finished
    // run, whose block is another's: it begins its own, which its plan
    // then takes over.
    let again = call("toolu_B", &["start", "looks", "build"]);
    assert_ne!(again["run_id"], early["run_id"]);
    let units = again["units"].as_array().unwrap();
    assert_eq!(units.len(), 1, "no row of the earlier run rides along");
    let replanned = call("toolu_B", &["plan", "looks", "--of", "build", "a"]);
    assert_eq!(replanned["run_id"], again["run_id"]);
    assert_eq!(replanned["units"][0]["status"], "running");
}

/// With no calling session a unit loop keeps nothing and sends nothing.
#[test]
fn a_unit_loop_with_no_calling_session_keeps_nothing() {
    let (_dir, tmp) = scratch();
    let (port, requests) = fake_tugcast(Answer::Never);
    register_fake_instance(&tmp, port);
    for args in [
        &["plan", "checks", "--of", "a", "b"][..],
        &["start", "checks", "a"],
        &["done", "checks", "a", "stalled"],
        &["amend", "checks", "a", "--history", "red before"],
        &["finish", "checks"],
    ] {
        silent(report(&tmp).arg("unit").args(args));
    }
    assert!(
        !tmp.join("tug-report-unit").exists(),
        "state was kept with nobody to report to"
    );
    assert!(
        requests.recv_timeout(Duration::from_millis(200)).is_err(),
        "the stand-in saw a request"
    );
}

/// `report gaps` reads the machine-global record tugcast writes, through
/// the same redirect every harness sets, ranking heads by count then time.
#[test]
fn gaps_lists_the_record_by_head_and_an_absent_record_is_empty() {
    use tugcore::report_gaps::{GapRow, ReportGaps};
    let (_dir, tmp) = scratch();
    let db = tmp.join("report_gaps.db");

    let empty = report(&tmp)
        .env("TUG_REPORT_GAPS_DB", &db)
        .arg("gaps")
        .output()
        .unwrap();
    assert!(empty.status.success());
    assert!(String::from_utf8_lossy(&empty.stdout).contains("no long unreported runs"));

    let gaps = ReportGaps::open(&db).unwrap();
    let row = |head: &str, wall_ms: i64| GapRow {
        head: head.into(),
        command: format!("{head} …"),
        project_dir: "/proj".into(),
        session_id: "seg-0".into(),
        wall_ms,
        ended_at_ms: 1_000,
    };
    gaps.record(&row("just build-app", 125_000)).unwrap();
    gaps.record(&row("cargo nextest", 30_000)).unwrap();
    gaps.record(&row("cargo nextest", 45_000)).unwrap();
    // A quick command that once hung: its call times put its median at a
    // second, so it is a stalled call rather than a gap.
    for _ in 0..4 {
        gaps.time("grep -rn", 1_000, 1_000).unwrap();
    }
    gaps.time("grep -rn", 300_000, 1_000).unwrap();
    gaps.record(&row("grep -rn", 300_000)).unwrap();
    drop(gaps);

    let out = report(&tmp)
        .env("TUG_REPORT_GAPS_DB", &db)
        .arg("gaps")
        .output()
        .unwrap();
    assert!(out.status.success());
    let text = String::from_utf8_lossy(&out.stdout);
    let lines: Vec<&str> = text.lines().collect();
    assert!(lines[1].starts_with("2 "), "{text}");
    assert!(lines[1].ends_with("cargo nextest"), "{text}");
    assert!(lines[1].contains(" 75s "), "{text}");
    assert!(lines[2].contains(" 2m 05s "), "{text}");
    assert!(lines[2].ends_with("just build-app"), "{text}");
    assert!(!lines[..3].iter().any(|l| l.contains("grep")), "{text}");
    assert!(lines[4].starts_with("stalled calls"), "{text}");
    assert!(lines[6].contains(" 5m 00s "), "{text}");
    assert!(lines[6].ends_with("grep -rn"), "{text}");

    let out = report(&tmp)
        .env("TUG_REPORT_GAPS_DB", &db)
        .args(["--json", "gaps"])
        .output()
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(json["data"]["gaps"][0]["head"], "cargo nextest");
    assert_eq!(json["data"]["gaps"][0]["count"], 2);
    assert_eq!(json["data"]["gaps"][0]["totalMs"], 75_000);
    assert_eq!(json["data"]["gaps"][0]["declared"], false);
    assert_eq!(json["data"]["stalled"][0]["head"], "grep -rn");
    assert_eq!(json["data"]["stalled"][0]["medianMs"], 1_000);
}

/// Each call posts its one counter as data and keeps nothing: a nested loop
/// is as many reports as its counters moved, and one that says it is over.
#[test]
fn a_level_posts_its_one_counter_and_a_finish_posts_none() {
    let (_dir, tmp) = scratch();
    let (port, requests) = fake_tugcast(Answer::Ok);
    register_fake_instance(&tmp, port);
    let post = |args: &[&str]| -> serde_json::Value {
        silent(
            report(&tmp)
                .env("TUG_SESSION_ID", "seg-0")
                .args(["level", "bench"])
                .args(args),
        );
        requests.recv_timeout(Duration::from_secs(5)).unwrap()
    };

    assert_eq!(
        post(&["movie", "13", "28", "h1"]),
        serde_json::json!({
            "op": "report",
            "tug_session_id": "seg-0",
            "label": "bench",
            "text": "h1",
            "unit": "level",
            "level": {"name": "movie", "n": 13, "total": 28, "item": "h1"},
            "shape": "levels",
            "needles": [],
        })
    );
    // One with no name of its own is named by its place, and one not begun
    // is on nothing.
    assert_eq!(post(&["run", "2", "3"])["level"]["item"], "run 2");
    assert!(post(&["run", "0", "3"])["level"].get("item").is_none());

    let failed = post(&[
        "run",
        "2",
        "3",
        "--failed",
        "--title",
        "a frame differs\nat 9",
    ]);
    assert_eq!(failed["level"]["failed"], true);
    assert_eq!(failed["level"]["title"], "a frame differs…");

    let finished = post(&["--finished"]);
    assert_eq!(finished["finished"], true);
    assert_eq!(finished["unit"], "level");
    assert!(finished.get("level").is_none(), "{finished}");
}

/// A counter is a name, a place and a size together, or it is refused.
#[test]
fn a_level_with_part_of_a_counter_is_refused() {
    let (_dir, tmp) = scratch();
    for args in [
        &["bench"][..],
        &["bench", "movie"],
        &["bench", "movie", "3"],
    ] {
        let out = report(&tmp).arg("level").args(args).output().unwrap();
        assert_eq!(out.status.code(), Some(2), "{args:?}");
    }
}

/// A wait on a file that appears part-way through: every probe is posted to
/// the block as a report with no total, the last one says the condition
/// held, and the verb exits 0 as soon as it does.
#[test]
fn a_wait_reports_each_probe_and_exits_when_its_condition_holds() {
    let (_dir, tmp) = scratch();
    let (port, requests) = fake_tugcast(Answer::Ok);
    register_fake_instance(&tmp, port);
    let flag = tmp.join("ready");

    let child = report(&tmp)
        .env("TUG_SESSION_ID", "seg-0")
        .args([
            "wait",
            "--label",
            "settle",
            "--until",
            &format!(
                "if test -e '{}'; then echo ready; else echo not yet; false; fi",
                flag.display()
            ),
            "--every",
            "0.1",
            "--for",
            "20",
        ])
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    // The condition holds only once the first probe has reported it did not,
    // so the test never races the verb's start-up against a timer.
    let first_body = requests
        .recv_timeout(Duration::from_secs(10))
        .expect("the first probe reports");
    std::fs::write(&flag, "1\n").unwrap();
    let out = child.wait_with_output().unwrap();
    assert_eq!(out.status.code(), Some(0), "{out:?}");

    let mut bodies = vec![first_body];
    while let Ok(body) = requests.recv_timeout(Duration::from_millis(500)) {
        bodies.push(body);
    }
    assert!(
        bodies.len() >= 2,
        "a probe before the file and one after: {bodies:?}"
    );
    for (i, body) in bodies.iter().enumerate() {
        assert_eq!(body["op"], "report");
        assert_eq!(body["label"], "settle");
        assert_eq!(body["unit"], "probe");
        assert_eq!(body["done"], (i + 1) as u64);
        assert!(body.get("total").is_none(), "a wait has no total: {body}");
        assert_eq!(body["limit_ms"], 20_000, "it says how long it may take");
        assert_eq!(body["shape"], "wait");
        assert!(body["wait"]["elapsed_ms"].is_u64(), "{body}");
    }
    assert_eq!(bodies[0]["wait"]["said"], "not yet");
    assert_eq!(bodies.last().unwrap()["wait"]["said"], "ready");
    let first = bodies[0]["text"].as_str().unwrap();
    assert!(
        first.starts_with("waiting ") && first.ends_with(" · not yet"),
        "{first}"
    );
    let last = bodies.last().unwrap()["text"].as_str().unwrap();
    assert!(
        last.starts_with("held after ") && last.ends_with(" · ready"),
        "{last}"
    );
}

/// A wait that never holds exits 1 at its deadline and names the last
/// probe's output, with or without a block to report to.
#[test]
fn a_wait_that_never_holds_fails_at_its_deadline_naming_the_last_probe() {
    let (_dir, tmp) = scratch();
    let out = report(&tmp)
        .args([
            "wait",
            "--label",
            "gate",
            "--until",
            "echo still held by tugcast; false",
            "--every",
            "0.1",
            "--for",
            "0.5",
        ])
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(1));
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(
        stderr.contains("report wait: gate did not hold within 0s"),
        "{stderr}"
    );
    assert!(
        stderr.contains("last probe: still held by tugcast"),
        "{stderr}"
    );
    assert!(out.stdout.is_empty());
}

/// A watched directory that grows part-way through: each round reports its
/// size as bytes against the expected total, and the wait ends, exit 0, once
/// the size reaches it.
#[test]
fn a_watched_directory_reports_bytes_and_ends_when_it_reaches_its_size() {
    let (_dir, tmp) = scratch();
    let (port, requests) = fake_tugcast(Answer::Ok);
    register_fake_instance(&tmp, port);
    let cache = tmp.join("cache");
    std::fs::create_dir_all(&cache).unwrap();
    std::fs::write(cache.join("part-1"), vec![0u8; 1000]).unwrap();

    let child = report(&tmp)
        .env("TUG_SESSION_ID", "seg-0")
        .args(["wait", "--label", "weights", "--watch"])
        .arg(&cache)
        .args(["--expect", "3kB", "--every", "0.1", "--for", "20"])
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    // The rest arrives only once the first round has reported the first part.
    let first = requests
        .recv_timeout(Duration::from_secs(10))
        .expect("the first round reports");
    std::fs::write(cache.join("part-2"), vec![0u8; 2000]).unwrap();
    let out = child.wait_with_output().unwrap();
    assert_eq!(out.status.code(), Some(0), "{out:?}");

    assert_eq!(first["unit"], "byte");
    assert_eq!(first["shape"], "amount", "a size with an end");
    assert_eq!(first["done"], 1000);
    assert_eq!(first["total"], 3000);
    let text = first["text"].as_str().unwrap();
    assert!(
        text.starts_with("waiting ") && text.contains("1.0 kB of 3.0 kB"),
        "{text}"
    );

    let mut last = first;
    while let Ok(body) = requests.recv_timeout(Duration::from_millis(500)) {
        last = body;
    }
    assert_eq!(last["done"], 3000);
    assert_eq!(
        last["finished"], true,
        "the size that reached its total ends the wait: {last}"
    );
    let text = last["text"].as_str().unwrap();
    assert!(
        text.starts_with("held after ") && text.contains("3.0 kB of 3.0 kB"),
        "{text}"
    );
}

/// A wait with nothing to end it is refused rather than run to its deadline.
#[test]
fn a_watch_with_no_end_is_refused() {
    let (_dir, tmp) = scratch();
    let out = report(&tmp)
        .args(["wait", "--label", "weights", "--watch"])
        .arg(&tmp)
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(2));
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(stderr.contains("has no end"), "{stderr}");
}

/// `report rewrite` in a project declaring a runner: the command it reads on
/// stdin.
fn rewrite(cwd: &Path, command: &str) -> (String, bool) {
    let mut child = tugtool()
        .args(["report", "rewrite", "--cwd"])
        .arg(cwd)
        .args(["--call", "reaudit_x"])
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .spawn()
        .expect("tugtool spawns");
    child
        .stdin
        .take()
        .unwrap()
        .write_all(command.as_bytes())
        .unwrap();
    let out = child.wait_with_output().unwrap();
    (String::from_utf8(out.stdout).unwrap(), out.status.success())
}

fn project_declaring_a_runner() -> tempfile::TempDir {
    let tmp = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(tmp.path().join(".tugtool")).unwrap();
    std::fs::write(
        tmp.path().join(".tugtool/config.toml"),
        "[[tugtool.report.runner]]\nmatch = \"sh run-checks.sh\"\nkind = \"lines\"\nsuite = \"checks\"\n\
         item = '^(?P<status>PASS|FAIL) (?P<name>\\S+)'\n",
    )
    .unwrap();
    tmp
}

/// The engine's re-audit runs its checks through this verb, so a check the
/// project's runner table knows is wrapped exactly as the hook would wrap a
/// Bash call from the same directory, behind the engine's own call mark.
#[test]
fn report_rewrite_wraps_a_declared_runner_behind_the_call_mark() {
    let tmp = project_declaring_a_runner();
    let (out, ok) = rewrite(tmp.path(), "sh run-checks.sh");
    assert!(ok);
    assert!(out.starts_with("# tug-call: reaudit_x"), "{out}");
    assert!(out.contains("test run --suite"), "{out}");
    assert!(out.ends_with("sh run-checks.sh"), "{out}");
}

/// A command no row knows comes back as it went in, behind the mark alone.
#[test]
fn report_rewrite_leaves_an_unknown_command_behind_the_mark() {
    let tmp = project_declaring_a_runner();
    let (out, ok) = rewrite(tmp.path(), "echo hello");
    assert!(ok);
    let mark = out.strip_suffix("echo hello").expect("the command is kept");
    assert!(mark.starts_with("# tug-call: reaudit_x"), "{out}");
    assert!(!mark.contains("test run"), "{out}");
}
