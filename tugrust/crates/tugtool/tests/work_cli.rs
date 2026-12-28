//! `tugtool work open`: every open item of a scratch checkout in wait order,
//! each with what it is blocked on, and under the list what the reading
//! doubts.

mod common;
use common::tugtool;
use tugcore::instance::Paths;
use tugcore::test_fixtures::git::{GitFixture, git};

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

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

    fn tug(&self) -> Command {
        let mut cmd = tugtool();
        cmd.env("TMPDIR", &self.state);
        cmd.env("TUG_DATA_DIR", &self.state);
        cmd.env("TUG_SESSION_ID", "sess-writer");
        cmd.current_dir(&self.root);
        cmd
    }

    fn ok(&self, args: &[&str]) -> String {
        let out = self.tug().args(args).output().unwrap();
        assert!(
            out.status.success(),
            "tugtool {args:?} failed: {}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8_lossy(&out.stdout).trim_end().to_string()
    }

    fn json(&self, args: &[&str]) -> serde_json::Value {
        let mut all = args.to_vec();
        all.push("--json");
        let envelope: serde_json::Value = serde_json::from_str(&self.ok(&all)).unwrap();
        envelope["data"].clone()
    }

    fn write(&self, rel: &str, text: &str) {
        let path = self.root.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    /// `briefs/<name>.md`, whose Exit opens with `exit`.
    fn brief(&self, name: &str, exit: &str) -> String {
        let rel = format!("briefs/{name}.md");
        self.write(&rel, &format!("# {name}\n\n## Exit\n\n{exit}\n"));
        rel
    }

    fn write_log(&self, line: &str) {
        let log = tugtool_core::paths::arc_log_path_at(&Paths::under(&self.state), &self.root);
        std::fs::create_dir_all(log.parent().unwrap()).unwrap();
        let mut text = std::fs::read_to_string(&log).unwrap_or_default();
        text.push_str(line);
        text.push('\n');
        std::fs::write(log, text).unwrap();
    }

    /// A cycle named `name` with one sketch, `A`; its id.
    fn cycle(&self, name: &str) -> String {
        let id = self.ok(&["cycle", "create", "--name", name]);
        let mut child = self
            .tug()
            .args(["sketch", "record", "--json"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        child
            .stdin
            .take()
            .unwrap()
            .write_all(format!("# Sketch\n\nWant {name}.\n").as_bytes())
            .unwrap();
        let out = child.wait_with_output().unwrap();
        assert!(out.status.success(), "{out:?}");
        let sketch: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
        let sketch_id = sketch["data"]["id"].as_str().unwrap().to_string();
        assert_eq!(self.ok(&["cycle", "add-sketch", &id, &sketch_id]), "A");
        id
    }
}

/// Every file under `dir`, with its bytes.
fn snapshot(dir: &Path) -> Vec<(PathBuf, Vec<u8>)> {
    let mut out = Vec::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        for e in std::fs::read_dir(&d).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() {
                stack.push(p);
            } else {
                out.push((p.clone(), std::fs::read(&p).unwrap()));
            }
        }
    }
    out.sort();
    out
}

#[test]
fn work_open_lists_every_open_item_in_wait_order_with_its_blockers_and_doubts() {
    let s = Scratch::new();
    let alpha = s.brief("alpha", "**An arc.** It carries the work.");
    let beta = s.brief("beta", "**An arc.** After alpha.");
    let probe = s.brief("probe", "**A spike** in `spikes/probe`.");
    let gamma = s.brief("gamma", "We will see.");
    let delta = s.brief("delta", "**An arc.** Later.");
    s.brief("loose", "**An arc.**");

    let run = s.cycle("Run");
    s.ok(&["cycle", "add-entry", &run, "--brief", &alpha, "--from", "A"]);
    s.ok(&[
        "cycle",
        "add-entry",
        &run,
        "--brief",
        &beta,
        "--wait",
        "1",
        "--from",
        "A",
        "--note",
        "after briefs/gamma.md lands",
    ]);
    s.ok(&["cycle", "add-entry", &run, "--brief", &probe, "--from", "A"]);
    s.write_log("2026-11-01T00:00:00.000Z  alpha  arc-start  brief.md");
    s.ok(&["cycle", "attach", &run, "1", "alpha"]);
    s.ok(&["brief", "stub", &alpha, "the export"]);

    // A recorded brief no entry holds, and an arc no entry carries.
    let gamma_id = s.ok(&["brief", "record", &gamma]);
    s.write_log("2026-11-02T00:00:00.000Z  solo  arc-start  brief.md");

    // A shelved cycle's entry comes after everything else.
    let later = s.cycle("Later");
    s.ok(&[
        "cycle",
        "add-entry",
        &later,
        "--brief",
        &delta,
        "--from",
        "A",
    ]);
    s.ok(&["cycle", "shelve", &later]);

    // The same brief recorded twice: a second record of gamma's path.
    let store = tugarc_core::brief::brief_root(&Paths::under(&s.state), &s.root);
    let twin = store.join("0000beef");
    std::fs::create_dir_all(&twin).unwrap();
    let record = std::fs::read_to_string(store.join(&gamma_id).join("brief.json")).unwrap();
    std::fs::write(
        twin.join("brief.json"),
        record.replace(&gamma_id, "0000beef"),
    )
    .unwrap();

    let before = snapshot(&s.state);
    let work = s.json(&["work", "open"]);
    assert_eq!(snapshot(&s.state), before, "work open writes nothing");

    let rows: Vec<(String, String, String)> = work["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| {
            (
                i["kind"].as_str().unwrap().to_string(),
                i["what"].as_str().unwrap().to_string(),
                i["state"].as_str().unwrap().to_string(),
            )
        })
        .collect();
    let row = |k: &str, w: &str, st: &str| (k.to_string(), w.to_string(), st.to_string());
    assert_eq!(
        rows,
        vec![
            row("entry", &alpha, "running"),
            row("entry", &beta, "waiting"),
            row("spike", "probe", "ready"),
            row("stub", "the export", "stub"),
            row("brief", &gamma, "open"),
            row("unrecorded", "briefs/loose.md", "unrecorded"),
            row("arc", "solo", "running"),
            row("entry", &delta, "ready"),
        ],
        "{work:#}"
    );
    let items = work["items"].as_array().unwrap();
    assert_eq!(items[0]["arc"], "alpha");
    assert_eq!(items[0]["blocked_on"].as_array().unwrap().len(), 0);
    assert_eq!(
        items[1]["blocked_on"],
        serde_json::json!([
            format!("waits on entry 1 {alpha} (running)"),
            "note: after briefs/gamma.md lands"
        ])
    );
    assert_eq!(items[2]["blocked_on"], serde_json::json!([]));
    assert_eq!(items[2]["detail"], "blocks");
    assert_eq!(
        items[3]["blocked_on"],
        serde_json::json!([
            format!("promised by {alpha}: no brief is written for it yet"),
            format!("brief it: /brief {run}/4"),
        ])
    );
    assert_eq!(items[7]["shelved"], true);
    assert_eq!(items[7]["cycle"], later.as_str());

    let doubts: Vec<(String, String)> = work["doubts"]
        .as_array()
        .unwrap()
        .iter()
        .map(|d| {
            (
                d["kind"].as_str().unwrap().to_string(),
                d["subject"].as_str().unwrap().to_string(),
            )
        })
        .collect();
    let d = |k: &str, s: &str| (k.to_string(), s.to_string());
    assert_eq!(
        doubts,
        vec![
            d("note", &format!("{run}/2")),
            d("exit", &gamma),
            d("twice", &gamma),
        ],
        "{work:#}"
    );

    let text = s.ok(&["work", "open"]);
    assert!(
        text.contains(&format!("{run}/2  waiting     {beta}")),
        "{text}"
    );
    assert!(
        text.contains(&format!("{later}/1  ready       {delta}  shelved")),
        "{text}"
    );
    assert!(text.contains("unrecorded  briefs/loose.md"), "{text}");
    assert!(
        text.contains(&format!("{run}/4  stub        the export\n")),
        "{text}"
    );
    assert!(
        text.contains(&format!("brief it: /brief {run}/4\n")),
        "{text}"
    );
    assert!(
        text.contains(&format!(
            "- {run}/2's note names briefs/gamma.md, which its waits do not carry: `tugtool cycle wait {run} 2 briefs/gamma.md` makes it one"
        )),
        "{text}"
    );
    assert!(
        text.contains(
            "- briefs/gamma.md: its Exit (\"We will see\") names no kind that can be read"
        ),
        "{text}"
    );
    assert!(
        text.contains(&format!(
            "- brief briefs/gamma.md is recorded twice, as 0000beef and {gamma_id}"
        )),
        "{text}"
    );

    // Carrying the wait answers the note's doubt.
    s.ok(&["cycle", "wait", &run, "2", "brief:briefs/gamma.md"]);
    let work = s.json(&["work", "open"]);
    assert!(
        !work["doubts"]
            .as_array()
            .unwrap()
            .iter()
            .any(|d| d["kind"] == "note"),
        "{work:#}"
    );
    assert!(
        work["items"][1]["blocked_on"]
            .as_array()
            .unwrap()
            .contains(&serde_json::json!(
                "waits on brief briefs/gamma.md, not landed"
            )),
        "{work:#}"
    );
}

#[test]
fn a_brief_whose_exit_is_a_spike_is_listed_as_its_spike_and_the_old_table_is_ignored() {
    let s = Scratch::new();
    // A project that still declares the retired table goes on working, and
    // nothing in it is read.
    s.write(
        ".tugtool/config.toml",
        "[tugtool.spikes]\nfiles = \"spikes/*/spike.toml\"\n",
    );
    s.write("spikes/probe/spike.toml", "state = \"closed\"\n");
    s.write("spikes/stray/spike.toml", "state = \"open\"\n");
    let config = s.json(&["arc", "config"]);
    let ignored = config["ignored"][0].as_str().unwrap();
    assert!(ignored.contains("[tugtool.spikes]"), "{ignored}");
    assert!(s.ok(&["arc", "config"]).contains(ignored));

    // On no cycle yet, the question is recorded and listed once.
    let probe = s.brief("probe", "**A code spike** in `spikes/probe`.");
    let spike = s.json(&["brief", "record", &probe])["spike"].clone();
    let work = s.json(&["work", "open"]);
    let items = work["items"].as_array().unwrap();
    assert_eq!(items.len(), 1, "{work:#}");
    assert_eq!(items[0]["kind"], "spike");
    assert_eq!(items[0]["what"], "probe");
    assert_eq!(items[0]["record"], spike);

    // Put on a cycle, its entry is that spike.
    let run = s.cycle("Run");
    s.ok(&["cycle", "add-entry", &run, "--brief", &probe, "--from", "A"]);
    let work = s.json(&["work", "open"]);
    let items = work["items"].as_array().unwrap();
    assert_eq!(items.len(), 1, "{work:#}");
    assert_eq!(items[0]["cycle"], run.as_str());
    assert_eq!(items[0]["record"], spike);
    assert_eq!(work["doubts"], serde_json::json!([]), "{work:#}");
    let shown = s.json(&["brief", "show", &probe]);
    assert_eq!(shown["placements"][0]["n"], 1, "{shown:#}");
    let shown = s.ok(&["brief", "show", &probe]);
    assert!(shown.contains("exit      spike"), "{shown}");
    assert_eq!(s.json(&["brief", "list"])[0]["exit"], "spike");

    // Answering it settles the entry and the brief.
    let id = spike.as_str().unwrap();
    s.ok(&["spike", "option", id, "Yes"]);
    s.ok(&["spike", "choose", id, "1"]);
    assert_eq!(s.ok(&["work", "open"]), "Nothing is open.");
    assert_eq!(
        s.json(&["brief", "show", &probe])["standing"]["outcome"],
        "done"
    );
}

#[test]
fn an_empty_checkout_has_nothing_open() {
    let s = Scratch::new();
    assert_eq!(s.ok(&["work", "open"]), "Nothing is open.");
}

#[test]
fn a_brief_recorded_under_a_worktree_path_is_listed_once_with_its_doubt() {
    let s = Scratch::new();
    let gamma = s.brief("gamma", "**An arc.** Later.");
    let gamma_id = s.ok(&["brief", "record", &gamma]);
    // A second record of gamma, made under an arc worktree's path.
    let store = tugarc_core::brief::brief_root(&Paths::under(&s.state), &s.root);
    let stray = store.join("0000cafe");
    std::fs::create_dir_all(&stray).unwrap();
    let record = std::fs::read_to_string(store.join(&gamma_id).join("brief.json")).unwrap();
    std::fs::write(
        stray.join("brief.json"),
        record.replace(&gamma_id, "0000cafe").replace(
            "\"briefs/gamma.md\"",
            "\".tug/worktrees/x/briefs/gamma.md\"",
        ),
    )
    .unwrap();

    let work = s.json(&["work", "open"]);
    let items = work["items"].as_array().unwrap();
    assert_eq!(items.len(), 1, "{work:#}");
    assert_eq!(items[0]["what"], gamma.as_str());
    assert_eq!(items[0]["brief_id"], gamma_id.as_str());
    let doubts = work["doubts"].as_array().unwrap();
    assert!(
        doubts
            .iter()
            .any(|d| d["kind"] == "twice" && d["subject"] == gamma.as_str()),
        "{work:#}"
    );
}
