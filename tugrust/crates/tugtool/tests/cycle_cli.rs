//! `tugtool cycle create|rename|add-entry|add-from|add-sketch|attach|keep|drop|find|list|show|check`:
//! a cycle's record written in a scratch checkout, and every entry's state
//! read back from the arc log; and an arc-less sketch recorded on stdin, the
//! way a skill with no arc records one; and an arc statement checked
//! without a write, and the statement records listed.

mod common;
use common::tugtool;
use tugcore::instance::Paths;
use tugcore::test_fixtures::git::{GitFixture, git};

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

struct Scratch {
    _repo_dir: tempfile::TempDir,
    _state_dir: tempfile::TempDir,
    root: PathBuf,
    state: PathBuf,
}

impl Scratch {
    fn new() -> Self {
        let repo_dir = tempfile::tempdir().unwrap();
        let state_dir = tempfile::tempdir().unwrap();
        let root = repo_dir.path().canonicalize().unwrap();
        let state = state_dir.path().canonicalize().unwrap();
        GitFixture::init(&root);
        std::fs::write(root.join("a.txt"), "base\n").unwrap();
        git(&root, &["add", "-A"]);
        git(&root, &["commit", "-q", "-m", "base"]);
        Scratch {
            _repo_dir: repo_dir,
            _state_dir: state_dir,
            root,
            state,
        }
    }

    fn tug_in(&self, cwd: &Path) -> Command {
        let mut cmd = tugtool();
        cmd.env("TMPDIR", &self.state);
        cmd.env("TUG_DATA_DIR", &self.state);
        cmd.env("TUG_SESSION_ID", "sess-writer");
        cmd.current_dir(cwd);
        cmd
    }

    fn out(&self, args: &[&str]) -> Output {
        self.tug_in(&self.root).args(args).output().unwrap()
    }

    fn ok(&self, args: &[&str]) -> String {
        let out = self.out(args);
        assert!(
            out.status.success(),
            "tugtool {args:?} failed: {}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    fn json(&self, args: &[&str]) -> serde_json::Value {
        let mut all = args.to_vec();
        all.push("--json");
        let envelope: serde_json::Value = serde_json::from_str(&self.ok(&all)).unwrap();
        envelope["data"].clone()
    }

    fn write_log(&self, line: &str) {
        let log = tugtool_core::paths::arc_log_path_at(&Paths::under(&self.state), &self.root);
        std::fs::create_dir_all(log.parent().unwrap()).unwrap();
        let mut text = std::fs::read_to_string(&log).unwrap_or_default();
        text.push_str(line);
        text.push('\n');
        std::fs::write(log, text).unwrap();
    }
}

#[test]
fn a_cycle_is_written_and_its_entries_read_from_the_arc_log() {
    let s = Scratch::new();

    let id = s.ok(&["cycle", "create", "--name", "Cycles"]);
    assert_eq!(id.len(), 8, "an id: {id}");

    // A sketch in the store, recorded through its own verb.
    let sketch = s.root.join(".tug/arcs/drawn/sketch.md");
    std::fs::create_dir_all(sketch.parent().unwrap()).unwrap();
    std::fs::write(&sketch, "# Sketch\n\nWant cycles.\n").unwrap();
    let recorded = s.ok(&["sketch", "record", "drawn"]);
    let sketch_id = recorded.split_whitespace().nth(1).unwrap().to_string();
    assert_eq!(s.ok(&["cycle", "add-sketch", &id, &sketch_id]), "A");
    assert!(
        !s.out(&["cycle", "add-sketch", &id, "00ff00ff"])
            .status
            .success()
    );

    assert_eq!(
        s.ok(&[
            "cycle",
            "add-entry",
            &id,
            "--brief",
            "briefs/one.md",
            "--from",
            "A"
        ]),
        "1"
    );
    let absolute = s.root.join("briefs/two.md");
    let second = s.json(&[
        "cycle",
        "add-entry",
        &id,
        "--brief",
        absolute.to_str().unwrap(),
        "--wait",
        "1",
        "--from",
        "A",
        "--note",
        "after the release",
    ]);
    assert_eq!(second["n"], 2);
    assert!(
        !s.out(&["cycle", "add-entry", &id, "--brief", "b.md"])
            .status
            .success(),
        "an entry that names no sketch is refused"
    );
    assert!(
        !s.out(&[
            "cycle",
            "add-entry",
            &id,
            "--brief",
            "b.md",
            "--from",
            "A",
            "--wait",
            "9"
        ])
        .status
        .success(),
        "a wait on no entry is refused"
    );

    assert!(
        !s.out(&["cycle", "attach", &id, "1", "alpha"])
            .status
            .success(),
        "no such arc in the log"
    );
    s.write_log("2026-11-01T00:00:00.000Z  alpha  arc-start  brief.md");
    s.write_log("2026-11-01T00:00:01.000Z  alpha  arc-stage  implement sess-9 -");
    let attached = s.json(&["cycle", "attach", &id, "1", "alpha"]);
    assert_eq!(attached["arc"]["name"], "alpha");
    assert_eq!(attached["arc"]["created"], "2026-11-01T00:00:00.000Z");

    // `show` reads from anywhere, with every entry's state.
    let elsewhere = tempfile::tempdir().unwrap();
    let show = |json: bool| {
        let mut cmd = s.tug_in(elsewhere.path());
        cmd.args(["cycle", "show", &id]);
        if json {
            cmd.arg("--json");
        }
        let out = cmd.output().unwrap();
        assert!(out.status.success(), "{out:?}");
        String::from_utf8_lossy(&out.stdout).into_owned()
    };
    let view: serde_json::Value = serde_json::from_str(&show(true)).unwrap();
    let data = &view["data"];
    assert_eq!(data["name"], "Cycles");
    assert_eq!(data["created_by"], "sess-writer");
    assert_eq!(data["project_dir"], s.root.to_str().unwrap());
    assert_eq!(data["landed"], 0);
    assert_eq!(data["sketches"][0]["id"], sketch_id.as_str());
    let entries = &data["entries"];
    assert_eq!(entries[0]["state"], "running");
    assert_eq!(entries[0]["from"][0], "A");
    assert_eq!(entries[0]["stages"][0]["session_id"], "sess-9");
    assert_eq!(entries[1]["state"], "waiting");
    assert_eq!(
        entries[1]["brief"], "briefs/two.md",
        "made relative to the root"
    );
    assert_eq!(entries[1]["note"], "after the release");
    let text = show(false);
    assert!(
        text.contains("1  running  briefs/one.md  arc alpha"),
        "{text}"
    );
    assert!(
        text.contains("2  waiting  briefs/two.md  waits 1"),
        "{text}"
    );

    s.write_log("2026-11-01T01:00:00.000Z  alpha  302d43b5d1  joined");
    let list = s.json(&["cycle", "list"]);
    assert_eq!(list[0]["id"], id.as_str());
    assert_eq!(list[0]["landed"], 1);
    assert_eq!(list[0]["total"], 2);
    assert_eq!(s.ok(&["cycle", "list"]), format!("{id}  1/2  Cycles"));
    let view: serde_json::Value = serde_json::from_str(&show(true)).unwrap();
    assert_eq!(view["data"]["entries"][1]["state"], "ready");

    let absent = s
        .tug_in(elsewhere.path())
        .args(["cycle", "show", "00ff00ff"])
        .output()
        .unwrap();
    assert_eq!(absent.status.code(), Some(3), "{absent:?}");
}

// A dropped arc's entry meets no wait, so the drop names what it strands and
// the command that frees it, and that command does.
#[test]
fn a_drop_names_what_it_strands_and_wait_remove_frees_it() {
    let s = Scratch::new();
    let id = s.ok(&["cycle", "create", "--name", "Stranded"]);
    let sketch = s.root.join(".tug/arcs/want/sketch.md");
    std::fs::create_dir_all(sketch.parent().unwrap()).unwrap();
    std::fs::write(&sketch, "# Sketch\n\nWant it.\n").unwrap();
    let recorded = s.ok(&["sketch", "record", "want"]);
    let sketch = recorded.split_whitespace().nth(1).unwrap().to_string();
    assert_eq!(s.ok(&["cycle", "add-sketch", &id, &sketch]), "A");
    for brief in ["briefs/one.md", "briefs/two.md"] {
        s.ok(&["cycle", "add-entry", &id, "--brief", brief, "--from", "A"]);
    }
    s.ok(&["cycle", "wait", &id, "2", "1"]);

    let dropped = s.ok(&["cycle", "drop", &id, "1"]);
    let free = format!("tugtool cycle wait {id} 2 1 --remove");
    assert!(dropped.contains("1  dropped"), "{dropped}");
    assert!(dropped.contains("2  still waits on 1"), "{dropped}");
    assert!(dropped.contains(&free), "{dropped}");
    assert_eq!(
        s.json(&["cycle", "show", &id])["entries"][1]["state"],
        "waiting"
    );

    // A wait the entry does not have is refused, and says what it has.
    let out = s.out(&["cycle", "wait", &id, "2", "7", "--remove"]);
    assert!(!out.status.success());
    let refusal = String::from_utf8_lossy(&out.stderr).to_string();
    assert!(refusal.contains("it waits on 1"), "{refusal}");

    let freed = s.ok(&["cycle", "wait", &id, "2", "1", "--remove"]);
    assert!(freed.contains("entry 2  waits on nothing"), "{freed}");
    assert_eq!(
        s.json(&["cycle", "show", &id])["entries"][1]["state"],
        "ready"
    );
}

// The same guarantees `cycle close` was tested for, under the verb's new
// spelling: Close became Drop All, and the old spelling has no alias.
#[test]
fn drop_all_drops_what_is_left_and_refuses_while_an_arc_runs() {
    let s = Scratch::new();
    let id = s.ok(&["cycle", "create", "--name", "Done"]);
    let mut sketches = Vec::new();
    for name in ["first", "second"] {
        let sketch = s.root.join(format!(".tug/arcs/{name}/sketch.md"));
        std::fs::create_dir_all(sketch.parent().unwrap()).unwrap();
        std::fs::write(&sketch, format!("# Sketch\n\nWant {name}.\n")).unwrap();
        let recorded = s.ok(&["sketch", "record", name]);
        sketches.push(recorded.split_whitespace().nth(1).unwrap().to_string());
    }
    assert_eq!(s.ok(&["cycle", "add-sketch", &id, &sketches[0]]), "A");
    assert_eq!(s.ok(&["cycle", "add-sketch", &id, &sketches[1]]), "B");
    for brief in ["briefs/one.md", "briefs/two.md"] {
        s.ok(&["cycle", "add-entry", &id, "--brief", brief, "--from", "A"]);
    }

    // An open arc refuses the drop, by name, and nothing is dropped.
    s.write_log("2026-11-01T00:00:00.000Z  alpha  arc-start  brief.md");
    s.ok(&["cycle", "attach", &id, "1", "alpha"]);
    let out = s.out(&["cycle", "drop", &id, "--all"]);
    assert!(!out.status.success());
    let refusal = String::from_utf8_lossy(&out.stderr).to_string();
    assert!(
        refusal.contains("arc alpha (entry 1) is still open"),
        "{refusal}"
    );
    assert_eq!(
        s.json(&["cycle", "show", &id])["entries"][1]["state"],
        "ready"
    );

    // The verb names one item or all of them, never both and never neither,
    // and `close` is no longer a verb.
    assert!(!s.out(&["cycle", "drop", &id]).status.success());
    assert!(
        !s.out(&["cycle", "drop", &id, "2", "--all"])
            .status
            .success()
    );
    assert!(!s.out(&["cycle", "close", &id]).status.success());
    assert_eq!(
        s.json(&["cycle", "show", &id])["entries"][1]["state"],
        "ready"
    );

    // Landed, it drops entry 2 and sketch B and the cycle is closed.
    s.write_log("2026-11-01T01:00:00.000Z  alpha  302d43b5d1  joined");
    assert_eq!(
        s.ok(&["cycle", "drop", &id, "--all"]),
        format!("2  dropped\nB  dropped\n{id}  closed")
    );
    assert_eq!(s.ok(&["cycle", "list"]), "");
    let shown = s.json(&["cycle", "show", &id]);
    assert_eq!(shown["closed"], true);
    assert_eq!(shown["entries"][0]["state"], "joined");
    assert_eq!(shown["entries"][1]["state"], "dropped");

    // Dropping all again drops nothing and says so in both forms.
    let again = s.json(&["cycle", "drop", &id, "--all"]);
    assert_eq!(again["id"], id.as_str());
    assert_eq!(again["closed"], true);
    assert_eq!(again["dropped"], serde_json::json!([]));
    assert_eq!(
        s.ok(&["cycle", "drop", &id, "--all"]),
        format!("{id}  closed")
    );
}

#[test]
fn a_finished_cycle_is_moved_to_completed_by_hand_and_moved_back() {
    let s = Scratch::new();
    let id = s.ok(&["cycle", "create", "--name", "Done"]);
    let sketch = s.root.join(".tug/arcs/done/sketch.md");
    std::fs::create_dir_all(sketch.parent().unwrap()).unwrap();
    std::fs::write(&sketch, "# Sketch\n\nWant it done.\n").unwrap();
    let recorded = s.ok(&["sketch", "record", "done"]);
    let sketch_id = recorded.split_whitespace().nth(1).unwrap().to_string();
    s.ok(&["cycle", "add-sketch", &id, &sketch_id]);
    for brief in ["briefs/one.md", "briefs/two.md"] {
        s.ok(&["cycle", "add-entry", &id, "--brief", brief, "--from", "A"]);
    }

    // Not finished: refused, naming why, and nothing is written.
    let out = s.out(&["cycle", "complete", &id]);
    assert!(!out.status.success());
    let refusal = String::from_utf8_lossy(&out.stderr).to_string();
    assert!(
        refusal.contains("cannot be moved to Completed"),
        "{refusal}"
    );
    assert!(refusal.contains("entry 1 is ready"), "{refusal}");
    assert!(s.json(&["cycle", "show", &id]).get("completed").is_none());

    // One landed and one dropped: finished, still listed, and the heading
    // says so.
    s.write_log("2026-11-01T00:00:00.000Z  alpha  arc-start  brief.md");
    s.ok(&["cycle", "attach", &id, "1", "alpha"]);
    s.write_log("2026-11-01T01:00:00.000Z  alpha  302d43b5d1  joined");
    s.ok(&["cycle", "drop", &id, "2"]);
    let text = s.ok(&["cycle", "show", &id]);
    assert!(text.contains("1/2 landed, finished\n"), "{text}");
    assert_eq!(s.ok(&["cycle", "list"]), format!("{id}  1/2  Done"));

    // Moved, it is closed and leaves the list; moving it again says so.
    assert_eq!(s.ok(&["cycle", "complete", &id]), format!("{id}  closed"));
    assert_eq!(s.ok(&["cycle", "list"]), "");
    let shown = s.json(&["cycle", "show", &id]);
    assert_eq!(shown["closed"], true);
    assert!(shown["completed"].is_string());
    assert!(
        s.ok(&["cycle", "show", &id])
            .contains("1/2 landed  closed\n"),
        "the heading reads closed"
    );
    let again = s.json(&["cycle", "complete", &id]);
    assert_eq!(again["changed"], false);
    assert_eq!(again["closed"], true);

    // Moved back, it is finished and listed again, never refused.
    let back = s.json(&["cycle", "uncomplete", &id]);
    assert_eq!(back["changed"], true);
    assert_eq!(back["closed"], false);
    assert!(back.get("completed").is_none());
    assert_eq!(s.ok(&["cycle", "list"]), format!("{id}  1/2  Done"));
    assert_eq!(s.ok(&["cycle", "uncomplete", &id]), format!("{id}  open"));
    assert!(!s.out(&["cycle", "uncomplete", "0000beef"]).status.success());
}

#[test]
fn a_shelved_cycle_leaves_the_list_and_comes_back_by_hand_or_by_work() {
    let s = Scratch::new();
    let id = s.ok(&["cycle", "create", "--name", "Later"]);
    let sketch = s.root.join(".tug/arcs/first/sketch.md");
    std::fs::create_dir_all(sketch.parent().unwrap()).unwrap();
    std::fs::write(&sketch, "# Sketch\n\nWant first.\n").unwrap();
    let recorded = s.ok(&["sketch", "record", "first"]);
    let sketch_id = recorded.split_whitespace().nth(1).unwrap().to_string();
    assert_eq!(s.ok(&["cycle", "add-sketch", &id, &sketch_id]), "A");
    for brief in ["briefs/one.md", "briefs/two.md"] {
        s.ok(&["cycle", "add-entry", &id, "--brief", brief, "--from", "A"]);
    }

    // An open arc refuses the shelve, by name, and nothing is stored.
    s.write_log("2026-11-01T00:00:00.000Z  alpha  arc-start  brief.md");
    s.ok(&["cycle", "attach", &id, "1", "alpha"]);
    let out = s.out(&["cycle", "shelve", &id]);
    assert!(!out.status.success());
    let refusal = String::from_utf8_lossy(&out.stderr).to_string();
    assert!(
        refusal.contains("cannot be shelved while arc alpha (entry 1) is still open"),
        "{refusal}"
    );
    assert!(s.json(&["cycle", "show", &id]).get("shelved").is_none());

    // Landed, the shelve takes the cycle off the list with nothing dropped;
    // `--all` and `show` say shelved.
    s.write_log("2026-11-01T01:00:00.000Z  alpha  302d43b5d1  joined");
    assert_eq!(s.ok(&["cycle", "shelve", &id]), format!("{id}  shelved"));
    assert_eq!(s.ok(&["cycle", "list"]), "");
    assert_eq!(s.json(&["cycle", "list"]), serde_json::json!([]));
    assert_eq!(
        s.ok(&["cycle", "list", "--all"]),
        format!("{id}  1/2  Later  shelved")
    );
    let all = s.json(&["cycle", "list", "--all"]);
    assert!(all[0]["shelved"].is_string(), "{all}");
    assert_eq!(all[0]["closed"], false);
    let text = s.ok(&["cycle", "show", &id]);
    let first = text.lines().next().unwrap_or_default();
    assert!(first.ends_with("1/2 landed  shelved"), "{text}");
    let shown = s.json(&["cycle", "show", &id]);
    assert!(shown["shelved"].is_string(), "{shown}");
    assert_eq!(shown["closed"], false);
    assert_eq!(shown["entries"][1]["state"], "ready");

    // Unshelved by hand, it is back as it was.
    let back = s.json(&["cycle", "unshelve", &id]);
    assert_eq!(back["changed"], true);
    assert!(back.get("shelved").is_none(), "{back}");
    assert_eq!(s.ok(&["cycle", "unshelve", &id]), format!("{id}  in view"));
    assert_eq!(s.ok(&["cycle", "list"]), format!("{id}  1/2  Later"));

    // Shelved again, an entry added brings it back in the same write.
    s.ok(&["cycle", "shelve", &id]);
    s.ok(&[
        "cycle",
        "add-entry",
        &id,
        "--brief",
        "briefs/three.md",
        "--from",
        "A",
    ]);
    assert_eq!(s.ok(&["cycle", "list"]), format!("{id}  1/3  Later"));
    assert!(s.json(&["cycle", "show", &id]).get("shelved").is_none());
}

#[test]
fn a_finished_cycle_stays_listed_until_drop_all_closes_it() {
    let s = Scratch::new();
    let id = s.ok(&["cycle", "create", "--name", "Closing"]);
    let mut sketches = Vec::new();
    for name in ["first", "second"] {
        let sketch = s.root.join(format!(".tug/arcs/{name}/sketch.md"));
        std::fs::create_dir_all(sketch.parent().unwrap()).unwrap();
        std::fs::write(&sketch, format!("# Sketch\n\nWant {name}.\n")).unwrap();
        let recorded = s.ok(&["sketch", "record", name]);
        sketches.push(recorded.split_whitespace().nth(1).unwrap().to_string());
    }
    assert_eq!(s.ok(&["cycle", "add-sketch", &id, &sketches[0]]), "A");
    assert_eq!(s.ok(&["cycle", "add-sketch", &id, &sketches[1]]), "B");
    for brief in ["briefs/one.md", "briefs/two.md"] {
        s.ok(&["cycle", "add-entry", &id, "--brief", brief, "--from", "A"]);
    }
    let listed = |all: bool| {
        let args: &[&str] = if all {
            &["cycle", "list", "--all"]
        } else {
            &["cycle", "list"]
        };
        s.json(args).as_array().unwrap().clone()
    };
    let refused = |item: &str| {
        let out = s.out(&["cycle", "drop", &id, item]);
        assert!(!out.status.success(), "drop {item} should be refused");
        String::from_utf8_lossy(&out.stderr).to_string()
    };

    // A running arc is discarded, never dropped; a landed one is settled.
    s.write_log("2026-11-01T00:00:00.000Z  alpha  arc-start  brief.md");
    s.ok(&["cycle", "attach", &id, "1", "alpha"]);
    assert!(refused("1").contains("still open"));
    s.write_log("2026-11-01T01:00:00.000Z  alpha  302d43b5d1  joined");
    assert!(refused("1").contains("landed"));
    assert!(refused("A").contains("entry 1"));
    refused("7");

    // One landed and one not started: open, and listed.
    assert_eq!(listed(false)[0]["closed"], false);

    // Entry 2 dropped, sketch B still pending: open.
    assert_eq!(s.ok(&["cycle", "drop", &id, "2"]), "2  dropped");
    assert_eq!(listed(false).len(), 1);
    let dropped = s.json(&["cycle", "drop", &id, "b"]);
    assert_eq!(dropped["id"], id.as_str());
    assert_eq!(dropped["sketch"], "B");

    // Every entry settled and no sketch pending: finished, and it stays on
    // the list, since moving finished work to Completed is the user's act.
    // Dropping items one at a time is not that act.
    let finished = listed(false);
    assert_eq!(finished.len(), 1);
    assert_eq!(finished[0]["closed"], false);
    assert_eq!(finished[0]["finished"], true);

    // Drop All with nothing left to drop is the closing gesture: closed, and
    // off the list.
    assert_eq!(
        s.ok(&["cycle", "drop", &id, "--all"]),
        format!("{id}  closed")
    );
    assert!(listed(false).is_empty());
    assert_eq!(s.ok(&["cycle", "list"]), "");
    let all = listed(true);
    assert_eq!(all.len(), 1);
    assert_eq!(all[0]["closed"], true);
    assert_eq!(all[0]["landed"], 1);
    assert_eq!(all[0]["total"], 2);
    assert_eq!(
        s.ok(&["cycle", "list", "--all"]),
        format!("{id}  1/2  Closing  closed")
    );

    // A closed cycle is still shown and still found.
    let shown = s.json(&["cycle", "show", &id]);
    assert_eq!(shown["closed"], true);
    assert_eq!(shown["entries"][1]["state"], "dropped");
    assert!(shown["sketches"][1]["dropped"].is_string());
    let text = s.ok(&["cycle", "show", &id]);
    assert!(text.contains("1/2 landed  closed"), "{text}");
    assert!(
        text.contains(&format!("B  sketch {}  dropped", sketches[1])),
        "{text}"
    );
    assert!(text.contains("2  dropped  briefs/two.md"), "{text}");
    assert_eq!(
        s.json(&["cycle", "find", "--brief", "briefs/two.md"])["id"],
        id.as_str()
    );

    // Run after all, the dropped entry reopens the cycle; when that arc
    // joins after the move, the cycle has finished again and waits for the
    // user again; and undoing that landing keeps it open.
    s.write_log("2099-11-02T00:00:00.000Z  beta  arc-start  brief.md");
    s.ok(&["cycle", "attach", &id, "2", "beta"]);
    assert_eq!(listed(false).len(), 1);
    assert_eq!(
        s.json(&["cycle", "show", &id])["entries"][1]["state"],
        "running"
    );
    s.write_log("2099-11-02T01:00:00.000Z  beta  9ac1e0f2aa  joined");
    let again = listed(false);
    assert_eq!(again.len(), 1);
    assert_eq!(again[0]["finished"], true);
    assert_eq!(again[0]["closed"], false);
    s.write_log("2099-11-02T02:00:00.000Z  beta  undone  reversed join (operation 4)");
    assert_eq!(listed(false).len(), 1);
}

/// Run `tugtool sketch record [args…] --json` with `text` on stdin and return
/// the envelope's data.
fn record_on_stdin(s: &Scratch, args: &[&str], text: &str) -> serde_json::Value {
    let mut child = s
        .tug_in(&s.root)
        .args(["sketch", "record"])
        .args(args)
        .arg("--json")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(text.as_bytes())
        .unwrap();
    let out = child.wait_with_output().unwrap();
    assert!(out.status.success(), "{out:?}");
    let envelope: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    envelope["data"].clone()
}

#[test]
fn a_skill_records_a_free_sketch_finds_its_entry_and_renames_by_hand() {
    let s = Scratch::new();

    // A sketch with no arc, read on stdin, then a new version under its id.
    let first = record_on_stdin(&s, &[], "# Sketch\n\nWant dockets.\n");
    let sketch_id = first["id"].as_str().unwrap().to_string();
    assert_eq!(first["minted"], true);
    let next = record_on_stdin(
        &s,
        &["--id", &sketch_id],
        "# Sketch\n\nWant dockets of many briefs.\n",
    );
    assert_eq!(next["id"], sketch_id.as_str());
    assert_eq!(next["version"], 2);
    assert_eq!(next["minted"], false);
    let shown = s.json(&["sketch", "show", &sketch_id]);
    assert!(shown.get("arc").is_none(), "tied to no arc: {shown}");
    assert_eq!(shown["text"], "# Sketch\n\nWant dockets of many briefs.\n");
    assert!(
        !s.out(&["sketch", "record", "drawn", "--id", &sketch_id])
            .status
            .success(),
        "an arc and an id together are refused"
    );

    // The cycle is created from it, and its entry found again by the brief.
    let id = s.ok(&["cycle", "create", "--name", "Dockets"]);
    assert_eq!(s.ok(&["cycle", "add-sketch", &id, &sketch_id]), "A");
    s.ok(&[
        "cycle",
        "add-entry",
        &id,
        "--brief",
        "briefs/one.md",
        "--from",
        "A",
    ]);
    s.ok(&[
        "cycle",
        "add-entry",
        &id,
        "--brief",
        "briefs/two.md",
        "--wait",
        "1",
        "--from",
        "A",
    ]);
    assert_eq!(
        s.ok(&["cycle", "find", "--brief", "briefs/two.md"]),
        format!("{id}  2")
    );
    let absolute = s.root.join("briefs/one.md");
    let found = s.json(&["cycle", "find", "--brief", absolute.to_str().unwrap()]);
    assert_eq!(found["id"], id.as_str());
    assert_eq!(found["n"], 1, "an absolute path inside the checkout");
    assert_eq!(s.ok(&["cycle", "find", "--brief", "briefs/none.md"]), "");
    assert!(
        s.json(&["cycle", "find", "--brief", "briefs/none.md"])
            .is_null()
    );

    // The cycle is found from its sketch, whichever session asks.
    assert_eq!(
        s.ok(&["cycle", "find", "--sketch", &sketch_id]),
        format!("{id}  A")
    );
    let other = s
        .tug_in(&s.root)
        .env("TUG_SESSION_ID", "sess-other")
        .args(["cycle", "find", "--sketch", &sketch_id, "--json"])
        .output()
        .unwrap();
    assert!(other.status.success(), "{other:?}");
    let other: serde_json::Value = serde_json::from_slice(&other.stdout).unwrap();
    assert_eq!(other["data"]["id"], id.as_str());
    assert_eq!(other["data"]["letter"], "A");
    assert_eq!(s.ok(&["cycle", "find", "--sketch", "00000000"]), "");
    assert!(
        !s.out(&["cycle", "list", "--mine"]).status.success(),
        "no cycle is found by the session"
    );
    assert_eq!(s.json(&["cycle", "list"]).as_array().unwrap().len(), 1);

    // A rename by hand keeps the id.
    assert_eq!(
        s.ok(&["cycle", "rename", &id, "--name", "Dockets of many briefs"]),
        "Dockets of many briefs"
    );
    assert_eq!(
        s.ok(&["cycle", "list"]),
        format!("{id}  0/2  Dockets of many briefs")
    );
    assert!(
        !s.out(&["cycle", "rename", &id, "--name", " "])
            .status
            .success(),
        "an empty name is refused"
    );
}

#[test]
fn a_cycles_emblem_and_tint_are_set_by_the_verb_and_mark_the_rotation() {
    let s = Scratch::new();
    let id = s.json(&["cycle", "create", "--name", "Looks"])["id"]
        .as_str()
        .unwrap()
        .to_owned();

    assert_eq!(
        s.ok(&["cycle", "emblem", &id, "crane", "--tint", "5"]),
        "crane"
    );
    let shown = s.json(&["cycle", "show", &id]);
    assert_eq!(shown["emblem"], "crane");
    assert_eq!(shown["tint"], 5);

    // Back to the ink, by `none` or by leaving the tint out.
    let set = s.json(&["cycle", "emblem", &id, "sun", "--tint", "none"]);
    assert_eq!(set["emblem"], "sun");
    assert!(set["tint"].is_null());
    s.ok(&["cycle", "emblem", &id, "sun"]);
    assert!(s.json(&["cycle", "show", &id])["tint"].is_null());

    // Each pick is a mark in the rotation, kept under the data root.
    let rotation = s.state.join("Tug").join("emblem_rotation.db");
    let marks = tugcore::emblem_rotation::EmblemRotation::open(&rotation)
        .unwrap()
        .marks()
        .unwrap();
    assert_eq!(marks.iter().sum::<u64>(), 3);

    // Refused, with nothing written: an id not among the hundred, a hue past
    // eight, and a cycle this checkout does not hold.
    for args in [
        vec!["cycle", "emblem", id.as_str(), "nonesuch"],
        vec!["cycle", "emblem", id.as_str(), "sun", "--tint", "9"],
        vec!["cycle", "emblem", id.as_str(), "sun", "--tint", "blue"],
        vec!["cycle", "emblem", "0badc0de", "sun"],
    ] {
        assert!(!s.out(&args).status.success(), "{args:?} is refused");
    }
    assert_eq!(s.json(&["cycle", "show", &id])["emblem"], "sun");
}

#[test]
fn a_second_sketch_that_stands_alone_is_reported_and_repaired_as_a_follower() {
    let s = Scratch::new();
    let check = |s: &Scratch, args: &[&str]| {
        s.tug_in(&s.state)
            .args(["cycle", "check"])
            .args(args)
            .output()
            .unwrap()
    };
    let id = s.ok(&["cycle", "create", "--name", "Records"]);
    let sketch = |text: &str| {
        record_on_stdin(&s, &[], text)["id"]
            .as_str()
            .unwrap()
            .to_string()
    };
    let first = sketch("# Sketch\n\nWant the records.\n");
    let later = sketch("# Sketch\n\nWant the fixups.\n");
    assert_eq!(s.ok(&["cycle", "add-sketch", &id, &first]), "A");
    assert_eq!(s.ok(&["cycle", "add-sketch", &id, &later]), "B");
    let shown = s.ok(&["cycle", "show", &id]);
    assert!(
        shown.contains(&format!("  B  sketch {later}  follows A")),
        "{shown}"
    );
    assert!(check(&s, &[]).status.success(), "a follower breaks nothing");

    // The record as it was written before a later sketch had to follow.
    let record_path = tugtool_core::paths::project_state_dir_at(&Paths::under(&s.state), &s.root)
        .join("cycles")
        .join(&id)
        .join("cycle.json");
    let read = || -> serde_json::Value {
        serde_json::from_str(&std::fs::read_to_string(&record_path).unwrap()).unwrap()
    };
    let mut record = read();
    assert_eq!(record["version"], 2);
    record["version"] = 1.into();
    record["sketches"][1]
        .as_object_mut()
        .unwrap()
        .remove("follows");
    std::fs::write(&record_path, serde_json::to_string_pretty(&record).unwrap()).unwrap();

    // The plain check reports it and writes nothing.
    let before = std::fs::read(&record_path).unwrap();
    let broken = check(&s, &[]);
    assert_eq!(broken.status.code(), Some(1), "{broken:?}");
    let text = String::from_utf8_lossy(&broken.stdout);
    assert!(text.contains(&format!("{id}  Records")), "{text}");
    assert!(
        text.contains("  sketch B follows no sketch and was never confirmed as a want of its own"),
        "{text}"
    );
    assert_eq!(std::fs::read(&record_path).unwrap(), before);

    // The repair makes it a follower under its own letter.
    let mended = check(&s, &["--repair"]);
    assert!(mended.status.success(), "{mended:?}");
    let text = String::from_utf8_lossy(&mended.stdout);
    assert!(
        text.contains(&format!("{id}  Records  sketch B now follows A")),
        "{text}"
    );
    let record = read();
    assert_eq!(record["version"], 2);
    assert_eq!(record["sketches"][1]["letter"], "B");
    assert_eq!(record["sketches"][1]["follows"], "A");

    let again: serde_json::Value =
        serde_json::from_slice(&check(&s, &["--repair", "--json"]).stdout).unwrap();
    assert_eq!(again["data"]["clean"], true);
    assert_eq!(again["data"]["repaired"], serde_json::json!([]));
}

#[test]
fn a_model_proposes_a_want_of_its_own_and_no_verb_confirms_it() {
    let s = Scratch::new();
    let id = s.ok(&["cycle", "create", "--name", "Records"]);
    let sketch = |text: &str| {
        record_on_stdin(&s, &[], text)["id"]
            .as_str()
            .unwrap()
            .to_string()
    };
    let first = sketch("# Sketch\n\nWant the records.\n");
    let later = sketch("# Sketch\n\nWant the round.\n");
    let third = sketch("# Sketch\n\nWant the export.\n");
    assert_eq!(s.ok(&["cycle", "add-sketch", &id, &first]), "A");
    assert_eq!(s.ok(&["cycle", "add-sketch", &id, &later]), "B");

    let refused = |args: &[&str], why: &str| {
        let out = s.out(args);
        assert!(!out.status.success(), "{args:?} is refused: {out:?}");
        let said = String::from_utf8_lossy(&out.stderr).to_string()
            + &String::from_utf8_lossy(&out.stdout);
        assert!(said.contains(why), "{args:?}: {said}");
    };
    refused(&["cycle", "propose", &id, "B"], "--reason");
    refused(
        &["cycle", "propose", &id, "B", "--reason", " "],
        "needs its reason",
    );
    let long = "r".repeat(241);
    refused(
        &["cycle", "propose", &id, "B", "--reason", &long],
        "at most 240",
    );
    refused(
        &["cycle", "propose", &id, "A", "--reason", "It is first."],
        "the cycle's first",
    );
    refused(
        &["cycle", "propose", &id, "Q", "--reason", "It is absent."],
        "has no sketch Q",
    );

    let proposed = s.json(&[
        "cycle",
        "propose",
        &id,
        "b",
        "--reason",
        "The round is separate work.",
    ]);
    assert_eq!(proposed["letter"], "B");
    assert_eq!(proposed["follows"], "A");
    assert_eq!(proposed["reason"], "The round is separate work.");
    let shown = s.json(&["cycle", "show", &id]);
    let b = &shown["sketches"][1];
    assert_eq!(b["follows"], "A", "a proposal moves nothing");
    assert_eq!(b["proposal"]["reason"], "The round is separate work.");
    assert!(
        b["proposal"].get("by").is_none(),
        "a session nobody answered for is left off: {b}"
    );
    assert!(b.get("confirmed").is_none());
    refused(
        &["cycle", "propose", &id, "B", "--reason", "Another reason."],
        "already has a proposal",
    );

    // The brief skill's verb proposes in the call that places the brief.
    std::fs::create_dir_all(s.root.join("briefs")).unwrap();
    std::fs::write(s.root.join("briefs/export.md"), "# Export\n").unwrap();
    let placed = s.json(&[
        "brief",
        "record",
        "briefs/export.md",
        "--sketch",
        &third,
        "--cycle",
        &id,
        "--propose",
        "Export is its own want.",
    ]);
    assert_eq!(placed["placed"]["cycle"], id.as_str());
    let shown = s.json(&["cycle", "show", &id]);
    let c = &shown["sketches"][2];
    assert_eq!(c["letter"], "C");
    assert_eq!(c["follows"], "A");
    assert_eq!(c["proposal"]["reason"], "Export is its own want.");

    // Nothing in tugtool confirms or declines.
    for verb in ["confirm", "decline", "keep-following"] {
        let out = s.out(&["cycle", verb, &id, "B"]);
        assert_eq!(
            out.status.code(),
            Some(2),
            "cycle {verb} is no verb: {out:?}"
        );
    }
}

#[test]
fn an_old_entry_is_repaired_and_the_check_reads_the_whole_machine() {
    let s = Scratch::new();
    let check = |s: &Scratch| {
        s.tug_in(&s.state)
            .args(["cycle", "check"])
            .output()
            .unwrap()
    };
    let clean = check(&s);
    assert!(clean.status.success(), "{clean:?}");
    assert_eq!(
        String::from_utf8_lossy(&clean.stdout).trim(),
        "every cycle on this machine is whole, every live arc is on one, and every brief has its own path"
    );

    // A record written before every entry had to name a sketch.
    let id = s.ok(&["cycle", "create", "--name", "Old"]);
    let record_path = tugtool_core::paths::project_state_dir_at(&Paths::under(&s.state), &s.root)
        .join("cycles")
        .join(&id)
        .join("cycle.json");
    let mut record: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(&record_path).unwrap()).unwrap();
    record["entries"] = serde_json::json!([
        {"n": 1, "brief": "briefs/index.md", "waits": [], "added": "2026-11-01T00:00:00Z"}
    ]);
    std::fs::write(&record_path, serde_json::to_string_pretty(&record).unwrap()).unwrap();

    let broken = check(&s);
    assert_eq!(broken.status.code(), Some(1), "{broken:?}");
    let text = String::from_utf8_lossy(&broken.stdout);
    assert!(text.contains(&format!("{id}  Old")), "{text}");
    assert!(text.contains("  entry 1 names no sketch"), "{text}");
    let report = s
        .tug_in(&s.state)
        .args(["cycle", "check", "--json"])
        .output()
        .unwrap();
    assert_eq!(report.status.code(), Some(1));
    let report: serde_json::Value = serde_json::from_slice(&report.stdout).unwrap();
    assert_eq!(report["data"]["clean"], false);
    assert_eq!(report["data"]["breaks"][0]["id"], id.as_str());

    // A sketch written from the brief, carrying it, then named by the entry.
    let sketch = record_on_stdin(&s, &[], "# Sketch\n\nWant the index.\n")["id"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(
        !s.out(&["cycle", "add-from", &id, "1", "--from", "A"])
            .status
            .success(),
        "no sketch A yet"
    );
    assert_eq!(
        s.ok(&[
            "cycle",
            "add-sketch",
            &id,
            &sketch,
            "--brief",
            "briefs/index.md"
        ]),
        "A"
    );
    let from = s.json(&["cycle", "add-from", &id, "1", "--from", "a"]);
    assert_eq!(from["from"], serde_json::json!(["A"]));
    assert_eq!(s.ok(&["cycle", "add-from", &id, "1", "--from", "A"]), "A");
    assert!(
        !s.out(&["cycle", "add-from", &id, "1"]).status.success(),
        "a letter is required"
    );
    assert!(check(&s).status.success(), "the record is whole again");

    // A live arc the door opened and never attached is listed beside the
    // breaks, and fails the check on its own.
    s.write_log("2026-11-03T00:00:00.000Z  loose  arc-start  briefs/loose.md");
    let gap = check(&s);
    assert_eq!(gap.status.code(), Some(1), "{gap:?}");
    let text = String::from_utf8_lossy(&gap.stdout);
    assert!(text.contains("arc loose  "), "{text}");
    assert!(text.trim_end().ends_with("is on no cycle"), "{text}");
    let report: serde_json::Value = serde_json::from_slice(
        &s.tug_in(&s.state)
            .args(["cycle", "check", "--json"])
            .output()
            .unwrap()
            .stdout,
    )
    .unwrap();
    assert_eq!(report["data"]["breaks"], serde_json::json!([]));
    assert_eq!(report["data"]["unattached"][0]["arc"], "loose");
    s.write_log("2026-11-03T00:01:00.000Z  loose  discarded  by hand");
    assert!(check(&s).status.success(), "a discarded arc is no gap");

    // A second record of the brief, made under a worktree path before such a
    // path was read in its own tree, is named with its twin and its repair.
    let store =
        tugtool_core::paths::project_state_dir_at(&Paths::under(&s.state), &s.root).join("briefs");
    let twin_dir = std::fs::read_dir(&store)
        .unwrap()
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .find(|p| {
            std::fs::read_to_string(p.join("brief.json"))
                .is_ok_and(|t| t.contains("\"path\": \"briefs/index.md\""))
        })
        .expect("the entry's brief has a record");
    let twin = twin_dir.file_name().unwrap().to_string_lossy().into_owned();
    let mut stray: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(twin_dir.join("brief.json")).unwrap())
            .unwrap();
    assert_eq!(stray["path"], "briefs/index.md");
    stray["id"] = "0000aaaa".into();
    stray["path"] = ".tug/worktrees/looks/briefs/index.md".into();
    std::fs::create_dir_all(store.join("0000aaaa")).unwrap();
    std::fs::write(
        store.join("0000aaaa/brief.json"),
        serde_json::to_string_pretty(&stray).unwrap(),
    )
    .unwrap();
    let strayed = check(&s);
    assert_eq!(strayed.status.code(), Some(1), "{strayed:?}");
    let text = String::from_utf8_lossy(&strayed.stdout);
    assert!(
        text.contains(&format!(
            "brief 0000aaaa  {}  is recorded at .tug/worktrees/looks/briefs/index.md, not briefs/index.md, which brief {twin} holds: tugtool brief merge 0000aaaa {twin}",
            stray["project_dir"].as_str().unwrap()
        )),
        "{text}"
    );
    let report: serde_json::Value = serde_json::from_slice(
        &s.tug_in(&s.state)
            .args(["cycle", "check", "--json"])
            .output()
            .unwrap()
            .stdout,
    )
    .unwrap();
    assert_eq!(report["data"]["strays"][0]["id"], "0000aaaa");
    assert_eq!(report["data"]["strays"][0]["twin"], twin.as_str());
    std::fs::remove_dir_all(store.join("0000aaaa")).unwrap();
    assert!(check(&s).status.success(), "the stray is gone");

    // The brief is found through its entry; a brief only a sketch carries is
    // found through the sketch.
    let found = s.json(&["cycle", "find", "--brief", "briefs/index.md"]);
    assert_eq!(found["n"], 1);
    assert!(found.get("letter").is_none(), "{found}");
    let other = record_on_stdin(&s, &[], "# Sketch\n\nWant more.\n")["id"]
        .as_str()
        .unwrap()
        .to_string();
    assert_eq!(
        s.ok(&[
            "cycle",
            "add-sketch",
            &id,
            &other,
            "--brief",
            "briefs/umbrella.md"
        ]),
        "B"
    );
    let found = s.json(&["cycle", "find", "--brief", "briefs/umbrella.md"]);
    assert_eq!(found["id"], id.as_str());
    assert_eq!(found["letter"], "B");
    assert!(found.get("n").is_none(), "{found}");
    assert_eq!(
        s.ok(&["cycle", "find", "--brief", "briefs/umbrella.md"]),
        format!("{id}  B")
    );
}

/// The queued-work fence names an arc for a brief; the `/arc` door, opening
/// that arc, fills the same entry rather than adding one, and a second
/// opening finds it already placed.
#[test]
fn a_queued_arc_is_filled_by_its_place_and_found_by_name() {
    let s = Scratch::new();
    let id = s.ok(&["cycle", "create", "--name", "Queue"]);
    let sketch = record_on_stdin(&s, &[], "# Sketch\n\nWant a queue.\n");
    let sketch_id = sketch["id"].as_str().unwrap().to_string();
    assert_eq!(s.ok(&["cycle", "add-sketch", &id, &sketch_id]), "A");

    let queued = s.json(&[
        "cycle",
        "queue",
        "alpha",
        "--brief",
        "briefs/one.md",
        "--cycle",
        &id,
        "--from",
        "A",
        "--label",
        "the first",
        "--turn",
        "4",
    ]);
    assert_eq!(queued["cycle"], id.as_str());
    assert_eq!(queued["n"], 1);
    assert_eq!(queued["outcome"], "added");
    let refused = s.out(&[
        "cycle",
        "queue",
        "alpha",
        "--brief",
        "briefs/one.md",
        "--cycle",
        &id,
    ]);
    assert!(!refused.status.success(), "one unsettled entry per name");

    s.write_log("2026-11-01T00:00:00.000Z  alpha  arc-start  briefs/one.md");
    assert_eq!(
        s.ok(&["cycle", "place", "alpha", "--brief", "briefs/one.md"]),
        format!("{id}  1  filled")
    );
    assert_eq!(
        s.ok(&["cycle", "find", "--arc", "alpha"]),
        format!("{id}  1")
    );
    assert_eq!(
        s.ok(&["cycle", "place", "alpha", "--brief", "briefs/one.md"]),
        format!("{id}  1  already")
    );

    let shown = s.json(&["cycle", "show", &id]);
    let entries = shown["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 1, "one entry, filled: {shown}");
    assert_eq!(s.ok(&["cycle", "find", "--arc", "nobody"]), "");
}

/// Run `tugtool cycle statement <args…>` with `text` on stdin.
fn statement_on_stdin(s: &Scratch, args: &[&str], text: &str) -> Output {
    let mut child = s
        .tug_in(&s.root)
        .args(["cycle", "statement"])
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(text.as_bytes())
        .unwrap();
    child.wait_with_output().unwrap()
}

/// Write `briefs/<name>.md` in the scratch checkout.
fn write_brief(s: &Scratch, name: &str) -> String {
    let path = format!("briefs/{name}.md");
    std::fs::create_dir_all(s.root.join("briefs")).unwrap();
    std::fs::write(s.root.join(&path), format!("# {name}\n")).unwrap();
    path
}

const TWO_ARCS: &str = r#"{"tugarcs": 1, "arcs": [
  {"name": "alpha", "brief": "briefs/alpha.md", "label": "the first"},
  {"name": "beta", "brief": "briefs/beta.md"}
]}"#;

fn stdout(out: &Output) -> String {
    String::from_utf8_lossy(&out.stdout).into_owned()
}

#[test]
fn statement_answers_ok_for_a_clean_spec() {
    let s = Scratch::new();
    write_brief(&s, "alpha");
    write_brief(&s, "beta");
    let out = statement_on_stdin(&s, &["-"], TWO_ARCS);
    assert!(out.status.success(), "{out:?}");
    assert_eq!(stdout(&out), "ok: 2 arcs\n");

    // The same spec from a file, and through the envelope.
    let file = s.state.join("spec.json");
    std::fs::write(&file, TWO_ARCS).unwrap();
    let data = s.json(&["cycle", "statement", file.to_str().unwrap()]);
    assert_eq!(data["arcs"][0]["name"], "alpha");
    assert_eq!(data["arcs"][0]["label"], "the first");
    assert_eq!(data["arcs"][1]["name"], "beta");
    assert_eq!(data["warnings"], serde_json::json!([]));
}

#[test]
fn statement_warns_of_a_missing_brief_and_exits_zero() {
    let s = Scratch::new();
    write_brief(&s, "alpha");
    let out = statement_on_stdin(&s, &["-"], TWO_ARCS);
    assert!(out.status.success(), "a warning is not a refusal: {out:?}");
    let text = stdout(&out);
    let lines: Vec<&str> = text.lines().collect();
    assert_eq!(lines[0], "ok: 2 arcs");
    assert_eq!(lines.len(), 2, "{text}");
    assert!(
        lines[1].starts_with("warning: ") && lines[1].contains("briefs/beta.md"),
        "{text}"
    );
}

#[test]
fn statement_refuses_a_non_spec_with_its_path_and_exits_two() {
    let s = Scratch::new();
    let out = statement_on_stdin(
        &s,
        &["-"],
        r#"{"tugarcs": 1, "arcs": [{"name": "alpha", "brief": "briefs/alpha.md"}, {"brief": "briefs/beta.md"}]}"#,
    );
    assert_eq!(out.status.code(), Some(2), "{out:?}");
    assert_eq!(
        stdout(&out),
        "not a valid arc statement: arcs[1].name: missing\n"
    );

    let out = statement_on_stdin(&s, &["-"], "not json at all");
    assert_eq!(out.status.code(), Some(2), "{out:?}");
    assert!(
        stdout(&out).starts_with("not a valid arc statement: "),
        "{out:?}"
    );
}

#[test]
fn statement_refuses_one_brief_named_for_two_arcs() {
    let s = Scratch::new();
    write_brief(&s, "alpha");
    let out = statement_on_stdin(
        &s,
        &["-"],
        r#"{"tugarcs": 1, "arcs": [{"name": "alpha", "brief": "briefs/alpha.md"}, {"name": "beta", "brief": "briefs/alpha.md"}]}"#,
    );
    assert_eq!(out.status.code(), Some(2), "{out:?}");
    assert_eq!(
        stdout(&out),
        "not a valid arc statement: arcs[1].brief: briefs/alpha.md is also the brief of alpha; every arc needs a brief of its own\n"
    );
}

/// A scratch checkout whose cycle has arc alpha queued on its own brief,
/// `briefs/alpha.md`, by another session than the one the scratch runs as,
/// and the cycle's id and that brief's path.
fn alpha_queued(s: &Scratch) -> (String, String) {
    let brief = write_brief(s, "alpha");
    let id = s.ok(&["cycle", "create", "--name", "Held"]);
    let sketch = record_on_stdin(s, &[], "# Sketch\n\nWant one arc.\n");
    let sketch_id = sketch["id"].as_str().unwrap().to_string();
    assert_eq!(s.ok(&["cycle", "add-sketch", &id, &sketch_id]), "A");
    let queued = s
        .tug_in(&s.root)
        .env("TUG_SESSION_ID", "sess-other")
        .args([
            "cycle", "queue", "alpha", "--brief", &brief, "--cycle", &id, "--from", "A",
        ])
        .output()
        .unwrap();
    assert!(queued.status.success(), "{queued:?}");
    (id, brief)
}

#[test]
fn statement_refuses_a_brief_another_arc_carries_and_writes_nothing() {
    let s = Scratch::new();
    let (_, brief) = alpha_queued(&s);
    let state = tugtool_core::paths::project_state_dir_at(&Paths::under(&s.state), &s.root);
    let before = snapshot(&state);
    let out = statement_on_stdin(
        &s,
        &["-"],
        &format!(r#"{{"tugarcs": 1, "arcs": [{{"name": "beta", "brief": "{brief}"}}]}}"#),
    );
    assert_eq!(out.status.code(), Some(2), "{out:?}");
    assert_eq!(
        stdout(&out),
        "not a valid arc statement: arcs[0].brief: briefs/alpha.md already carries arc alpha; write a brief of its own for beta\n"
    );
    assert_eq!(snapshot(&state), before, "a check writes nothing");
}

#[test]
fn queue_refuses_a_brief_another_arc_carries() {
    let s = Scratch::new();
    let (id, brief) = alpha_queued(&s);
    let shown = s.ok(&["cycle", "show", &id]);
    let out = s.out(&["cycle", "queue", "beta", "--brief", &brief, "--cycle", &id]);
    assert!(!out.status.success(), "{out:?}");
    let said = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(said.contains("already carries arc alpha"), "{said}");
    assert_eq!(s.ok(&["cycle", "show", &id]), shown, "no entry is added");
}

#[test]
fn statement_takes_a_whole_fence_on_stdin() {
    let s = Scratch::new();
    write_brief(&s, "alpha");
    write_brief(&s, "beta");
    let fence = format!("```tugarcs\n{TWO_ARCS}\n```\n");
    let out = statement_on_stdin(&s, &["-"], &fence);
    assert!(out.status.success(), "{out:?}");
    assert_eq!(stdout(&out), "ok: 2 arcs\n");
}

/// Every file under `dir` and its bytes, so two readings compare whole.
fn snapshot(dir: &Path) -> Vec<(PathBuf, Vec<u8>)> {
    let mut out = Vec::new();
    let Ok(entries) = std::fs::read_dir(dir) else {
        return out;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            out.extend(snapshot(&path));
        } else {
            out.push((path.clone(), std::fs::read(&path).unwrap()));
        }
    }
    out.sort();
    out
}

#[test]
fn statement_writes_nothing() {
    let s = Scratch::new();
    write_brief(&s, "alpha");
    s.ok(&["cycle", "create", "--name", "Checked"]);
    let state = tugtool_core::paths::project_state_dir_at(&Paths::under(&s.state), &s.root);
    let before = snapshot(&state);
    assert!(
        !before.is_empty(),
        "the cycle is on disk to compare against"
    );

    let out = statement_on_stdin(&s, &["-"], TWO_ARCS);
    assert!(out.status.success(), "{out:?}");
    let out = statement_on_stdin(&s, &["-"], "{\"tugarcs\": 2}");
    assert_eq!(out.status.code(), Some(2), "{out:?}");
    assert_eq!(snapshot(&state), before, "a check writes nothing");
}

#[test]
fn stated_lists_a_held_statement() {
    use tugarc_core::statement::{Source, StatedArc, Statement, state_arcs};
    use tugarc_core::work_log::{By, Privacy};

    let s = Scratch::new();
    write_brief(&s, "alpha");
    write_brief(&s, "beta");
    assert_eq!(s.ok(&["cycle", "stated"]), "", "no statement yet");

    let session = "0f3c1e5a-9b27-4c1d-8e36-5a7f2d4b6c90";
    let arcs = ["alpha", "beta"]
        .iter()
        .map(|name| StatedArc {
            name: name.to_string(),
            brief: format!("briefs/{name}.md"),
            label: None,
            after: None,
        })
        .collect();
    state_arcs(
        &Paths::under(&s.state),
        &s.root,
        &Statement {
            arcs,
            source: Source::Prose,
        },
        &By {
            session: Some(session.into()),
            turn: Some(3),
            privacy: Privacy::Public,
            segments: Vec::new(),
        },
    )
    .unwrap();

    assert_eq!(
        s.ok(&["cycle", "stated"]),
        format!("{session}  turn 3\n  alpha  held\n  beta  held")
    );
    let records = s.json(&["cycle", "stated"]);
    assert_eq!(records[0]["session"], session);
    assert_eq!(records[0]["turn"], 3);
    assert_eq!(records[0]["arcs"][1]["name"], "beta");
    assert!(records[0]["arcs"][1].get("cycle").is_none(), "{records}");
}

fn keep_lines(s: &Scratch) -> Vec<serde_json::Value> {
    let log = tugarc_core::work_log::work_log_path(&Paths::under(&s.state), &s.root);
    std::fs::read_to_string(log)
        .unwrap_or_default()
        .lines()
        .filter_map(|l| serde_json::from_str::<serde_json::Value>(l).ok())
        .filter(|l| l["kind"] == "cycle.keep")
        .collect()
}

#[test]
fn keep_asks_for_an_open_cycle_and_refuses_a_closed_or_unknown_one() {
    let s = Scratch::new();
    let id = s.ok(&["cycle", "create", "--name", "Kept"]);
    let sketch = s.root.join(".tug/arcs/kept/sketch.md");
    std::fs::create_dir_all(sketch.parent().unwrap()).unwrap();
    std::fs::write(&sketch, "# Sketch\n\nWant it kept.\n").unwrap();
    let recorded = s.ok(&["sketch", "record", "kept"]);
    let sketch_id = recorded.split_whitespace().nth(1).unwrap().to_string();
    s.ok(&["cycle", "add-sketch", &id, &sketch_id]);
    s.ok(&[
        "cycle",
        "add-entry",
        &id,
        "--brief",
        "briefs/one.md",
        "--from",
        "A",
    ]);

    assert_eq!(
        s.ok(&[
            "cycle",
            "keep",
            &id,
            "--note",
            "that arc is not part of this run"
        ]),
        format!("asked the keeper to tend cycle {id}")
    );
    let lines = keep_lines(&s);
    assert_eq!(lines.len(), 1);
    assert_eq!(lines[0]["object"]["cycle"], id.as_str());
    assert_eq!(lines[0]["object"]["n"], 0);
    assert_eq!(
        lines[0]["detail"]["note"],
        "that arc is not part of this run"
    );
    assert_eq!(lines[0]["session"], "sess-writer");

    let unknown = s.out(&["cycle", "keep", "0000beef"]);
    assert!(!unknown.status.success());

    // Shelved, the cycle is left alone until it is unshelved, and no line
    // is written.
    s.ok(&["cycle", "shelve", &id]);
    let shelved = s.out(&["cycle", "keep", &id]);
    assert!(!shelved.status.success());
    assert!(
        String::from_utf8_lossy(&shelved.stderr).contains(&format!("cycle {id} is shelved")),
        "{shelved:?}"
    );
    assert_eq!(keep_lines(&s).len(), 1);
    s.ok(&["cycle", "unshelve", &id]);

    // Every entry landed and the sketch used: finished, but still open
    // until the user moves it, so the keeper may still be asked to look.
    s.write_log("2026-11-01T00:00:00.000Z  alpha  arc-start  briefs/one.md");
    s.ok(&["cycle", "attach", &id, "1", "alpha"]);
    s.write_log("2026-11-01T01:00:00.000Z  alpha  302d43b5d1  joined");
    s.ok(&["cycle", "keep", &id]);
    assert_eq!(keep_lines(&s).len(), 2);

    // Closed by Drop All, it is left alone.
    s.ok(&["cycle", "drop", &id, "--all"]);
    let closed = s.out(&["cycle", "keep", &id]);
    assert!(!closed.status.success());
    assert!(
        String::from_utf8_lossy(&closed.stderr).contains(&format!(
            "cycle {id} is closed: the keeper leaves finished work alone"
        )),
        "{}",
        String::from_utf8_lossy(&closed.stderr)
    );
    assert_eq!(keep_lines(&s).len(), 2, "a refused keep appends nothing");
}

#[test]
fn a_brief_leaves_stubs_and_a_brief_for_one_fills_it() {
    let s = Scratch::new();
    let promising = write_brief(&s, "frames");
    let id = s.ok(&["cycle", "create", "--name", "Frames"]);
    let sketch = record_on_stdin(&s, &[], "# Sketch\n\nWant frames.\n");
    let sketch_id = sketch["id"].as_str().unwrap().to_string();
    assert_eq!(s.ok(&["cycle", "add-sketch", &id, &sketch_id]), "A");
    s.ok(&[
        "cycle",
        "add-entry",
        &id,
        "--brief",
        &promising,
        "--from",
        "A",
    ]);
    s.write_log("2026-11-01T00:00:00.000Z  frames  arc-start  brief.md");
    s.ok(&["cycle", "attach", &id, "1", "frames"]);
    s.write_log("2026-11-01T01:00:00.000Z  frames  302d43b5d1  joined");
    assert_eq!(s.json(&["cycle", "show", &id])["finished"], true);

    let promised = s.ok(&[
        "brief",
        "stub",
        &promising,
        "the motion pass",
        "the export",
        "--group",
        "later stages",
    ]);
    assert_eq!(
        promised,
        format!("{id}  entry 2  stub: the motion pass\n{id}  entry 3  stub: the export")
    );
    let again = s.ok(&["brief", "stub", &promising, "the export"]);
    assert_eq!(again, format!("{id}  entry 3  already a stub: the export"));

    let shown = s.json(&["cycle", "show", &id]);
    assert_eq!(shown["finished"], false, "stubs hold the cycle open");
    assert_eq!(shown["entries"][1]["state"], "stub");
    assert_eq!(shown["entries"][1]["stub"]["text"], "the motion pass");
    assert_eq!(shown["entries"][1]["stub"]["brief"], promising.as_str());
    assert_eq!(
        (shown["run_total"].as_u64(), shown["stubs"].as_u64()),
        (Some(1), Some(2))
    );
    let text = s.ok(&["cycle", "show", &id]);
    assert!(
        text.starts_with(&format!("{id}  Frames  1/1 landed, 2 stubs\n")),
        "{text}"
    );
    assert!(
        text.contains(&format!(
            "2  stub     promised by {promising}: the motion pass  group later stages  from A"
        )),
        "{text}"
    );
    assert!(
        s.ok(&["cycle", "list"])
            .contains(&format!("{id}  1/1, 2 stubs  Frames")),
        "the list counts scoped work, with the stubs beside it"
    );
    let check = s.out(&["cycle", "check"]);
    assert!(check.status.success(), "a stub breaks no chain: {check:?}");

    // A group is set and cleared on entries already on record.
    assert_eq!(
        s.ok(&["cycle", "group", &id, "3", "--label", "export"]),
        "3  group export"
    );
    assert_eq!(
        s.ok(&["cycle", "group", &id, "3", "--label", "export"]),
        format!("{id}  no group changed")
    );
    assert_eq!(
        s.ok(&["cycle", "group", &id, "3", "--clear"]),
        "3  group cleared"
    );
    assert!(
        !s.out(&["cycle", "group", &id, "9", "--label", "x"])
            .status
            .success()
    );
    assert!(
        !s.out(&["cycle", "group", &id, "3", "--label", "  "])
            .status
            .success()
    );
    assert!(
        !s.out(&["cycle", "group", &id, "3"]).status.success(),
        "a label or --clear"
    );

    let motion = write_brief(&s, "motion");
    let filled = s.json(&[
        "brief",
        "record",
        &motion,
        "--from-brief",
        &promising,
        "--entry",
        "2",
    ]);
    assert_eq!(filled["placed"]["n"], 2);
    assert_eq!(filled["placed"]["outcome"], "filled");
    let shown = s.json(&["cycle", "show", &id]);
    assert_eq!(shown["entries"][1]["brief"], motion.as_str());
    assert_eq!(shown["entries"][1]["state"], "ready");
    assert!(shown["entries"][1].get("stub").is_none());

    assert!(
        s.ok(&["cycle", "show", &id])
            .starts_with(&format!("{id}  Frames  1/2 landed, 1 stub\n")),
        "one is counted in the singular"
    );
    let refused = s.out(&["cycle", "complete", &id]);
    assert!(!refused.status.success(), "{refused:?}");
    assert!(
        String::from_utf8_lossy(&refused.stderr).contains("entry 2 is ready, entry 3 is a stub"),
        "{refused:?}"
    );

    assert_eq!(s.ok(&["cycle", "drop", &id, "3"]), "3  dropped");
    assert_eq!(s.ok(&["cycle", "drop", &id, "2"]), "2  dropped");
    assert_eq!(s.json(&["cycle", "show", &id])["finished"], true);
    let refused = s.out(&["brief", "stub", "briefs/none.md", "x"]);
    assert!(!refused.status.success(), "{refused:?}");
    // The retired spellings are gone, not aliased.
    for verb in ["owe", "promise"] {
        assert!(!s.out(&["brief", verb, &promising, "x"]).status.success());
    }
    assert!(
        !s.out(&["brief", "record", &motion, "--owed", "2"])
            .status
            .success()
    );
}

/// A second project beside `s`, a checkout of its own that shares `s`'s
/// data dir, as two projects on one machine share one: the TempDir that
/// keeps it, and its root.
fn another_project() -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    GitFixture::init(&root);
    std::fs::create_dir_all(root.join(".tugtool")).unwrap();
    std::fs::write(root.join(".tugtool/config.toml"), "").unwrap();
    std::fs::write(root.join("index.html"), "site\n").unwrap();
    git(&root, &["add", "-A"]);
    git(&root, &["commit", "-q", "-m", "base"]);
    (dir, root)
}

/// Run `tugtool <args…>` in `cwd`, with the machine-global session index
/// redirected into the scratch state too, and return its stdout; a failure
/// fails the test.
fn ok_in(s: &Scratch, cwd: &Path, args: &[&str]) -> String {
    let out = s
        .tug_in(cwd)
        .env("TUG_SESSION_INDEX_DB", s.state.join("session_index.db"))
        .args(args)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "tugtool {args:?} in {} failed: {}{}",
        cwd.display(),
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

fn json_in(s: &Scratch, cwd: &Path, args: &[&str]) -> serde_json::Value {
    let mut all = args.to_vec();
    all.push("--json");
    let envelope: serde_json::Value = serde_json::from_str(&ok_in(s, cwd, &all)).unwrap();
    envelope["data"].clone()
}

/// A cycle in `s` whose one entry holds a recorded brief, queued for arc
/// `arc`: the cycle's id and the brief's absolute path.
fn brief_queued_here(s: &Scratch, arc: &str) -> (String, String) {
    let id = s.ok(&["cycle", "create", "--name", "Folio"]);
    let sketch = record_on_stdin(s, &[], "# Sketch\n\nPut a sheet on the site.\n");
    let sketch_id = sketch["id"].as_str().unwrap().to_string();
    assert_eq!(s.ok(&["cycle", "add-sketch", &id, &sketch_id]), "A");
    let brief = write_brief(s, "folio-site");
    s.ok(&["brief", "record", &brief, "--sketch", &sketch_id]);
    s.ok(&["cycle", "queue", arc, "--brief", &brief, "--cycle", &id]);
    let shown = s.json(&["cycle", "show", &id]);
    assert_eq!(shown["entries"].as_array().unwrap().len(), 1, "{shown}");
    assert_eq!(shown["entries"][0]["state"], "ready");
    let abs = s.root.join(&brief).to_string_lossy().into_owned();
    (id, abs)
}

/// Open arc `arc` in checkout `site` and commit one round on it.
fn open_with_a_round(s: &Scratch, site: &Path, arc: &str) {
    ok_in(s, site, &["arc", "create", arc]);
    let worktree = site.join(".tug/worktrees").join(arc);
    std::fs::write(worktree.join("folio.astro"), "<figure/>\n").unwrap();
    git(&worktree, &["add", "-A"]);
    git(&worktree, &["commit", "-q", "-m", "round"]);
}

#[test]
fn an_arc_opened_in_another_project_fills_its_briefs_entry_and_its_join_lands_it() {
    let s = Scratch::new();
    let (_site_dir, site) = another_project();
    let (id, abs) = brief_queued_here(&s, "folio-site");

    open_with_a_round(&s, &site, "folio-site");
    let placed = json_in(
        &s,
        &site,
        &["cycle", "place", "folio-site", "--brief", &abs],
    );
    assert_eq!(placed["cycle"], id.as_str(), "{placed}");
    assert_eq!(placed["n"], 1);
    assert_eq!(placed["outcome"], "filled");
    assert_eq!(
        s.json(&["cycle", "show", &id])["entries"][0]["state"],
        "running"
    );
    assert_eq!(
        json_in(
            &s,
            &site,
            &["cycle", "place", "folio-site", "--brief", &abs]
        )["outcome"],
        "already"
    );
    assert_eq!(
        ok_in(&s, &site, &["cycle", "list", "--all"]),
        "",
        "the arc's own project starts no cycle of its own"
    );
    assert_eq!(
        s.ok(&["brief", "list"]).lines().count(),
        1,
        "and the brief keeps its one record"
    );

    ok_in(&s, &site, &["arc", "join", "folio-site", "--unaudited"]);
    let shown = s.json(&["cycle", "show", &id]);
    let entry = &shown["entries"][0];
    assert_eq!(entry["state"], "joined", "{shown}");
    assert_eq!(entry["arc"]["name"], "folio-site", "{shown}");
    assert_eq!(shown["finished"], true, "{shown}");
    assert_eq!(shown["closed"], false, "open until it is moved: {shown}");
    // The entry names the commit the arc landed as, in its own project.
    let head = git(&site, &["rev-parse", "HEAD"]);
    let joined_as = entry["joined_as"].as_str().unwrap_or_default().to_string();
    assert!(
        joined_as.len() >= 7 && head.trim().starts_with(&joined_as),
        "joined_as {joined_as:?} names the site's head {head}: {shown}"
    );
    assert_eq!(
        entry["arc"]["project"],
        site.to_string_lossy().as_ref(),
        "{shown}"
    );
    let line = s.ok(&["cycle", "show", &id]);
    assert!(
        line.contains(&format!(
            "arc folio-site  in {}  as {joined_as}",
            site.display()
        )),
        "{line}"
    );
}

#[test]
fn a_cycle_of_its_own_started_before_the_briefs_cycle_was_found_is_released_to_it() {
    let s = Scratch::new();
    let (_site_dir, site) = another_project();
    let (id, abs) = brief_queued_here(&s, "folio-site");

    // The door as it ran before: no cycle in the arc's project held the
    // arc's copy of the brief, so it started one from a sketch of its own.
    open_with_a_round(&s, &site, "folio-site");
    let copy = site.join(".tug/arcs/folio-site");
    std::fs::create_dir_all(&copy).unwrap();
    std::fs::write(copy.join("sketch.md"), "# Sketch\n\nFrom the brief.\n").unwrap();
    let fresh = json_in(&s, &site, &["sketch", "record", "folio-site"]);
    let fresh = fresh["id"].as_str().unwrap().to_string();
    let stray = json_in(
        &s,
        &site,
        &[
            "cycle",
            "place",
            "folio-site",
            "--brief",
            ".tug/arcs/folio-site/brief.md",
            "--sketch",
            &fresh,
            "--name",
            "Folio",
        ],
    );
    assert_eq!(stray["outcome"], "started", "{stray}");
    let stray = stray["cycle"].as_str().unwrap().to_string();

    // Placed again on the brief it was handed, it goes where that brief is
    // queued, and the cycle of its own is emptied.
    let placed = json_in(
        &s,
        &site,
        &["cycle", "place", "folio-site", "--brief", &abs],
    );
    assert_eq!(placed["cycle"], id.as_str(), "{placed}");
    assert_eq!(placed["outcome"], "filled");
    let released = json_in(&s, &site, &["cycle", "show", &stray]);
    assert_eq!(
        released["entries"].as_array().unwrap().len(),
        0,
        "{released}"
    );
    assert_eq!(released["closed"], true, "{released}");
    assert_eq!(
        s.json(&["cycle", "show", &id])["sketches"]
            .as_array()
            .unwrap()
            .len(),
        1,
        "the entry keeps the sketch it came from; the door's is not added"
    );

    ok_in(&s, &site, &["arc", "join", "folio-site", "--unaudited"]);
    let shown = s.json(&["cycle", "show", &id]);
    assert_eq!(shown["entries"][0]["state"], "joined", "{shown}");
    assert_eq!(shown["finished"], true, "{shown}");
    assert_eq!(
        shown["closed"], false,
        "finished work stays open until it is moved: {shown}"
    );
}
