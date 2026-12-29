//! `tugtool spike` and `tugtool checklist` over a scratch store: each verb,
//! the refusals, a sketch recorded for an item, and what `cycle show`,
//! `cycle list`, `cycle check` and `work open` say of both.

mod common;
use common::tugtool;
use tugcore::test_fixtures::git::{GitFixture, git};

use std::io::Write;
use std::path::PathBuf;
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

    fn tug(&self) -> Command {
        let mut cmd = tugtool();
        cmd.env("TMPDIR", &self.state);
        cmd.env("TUG_DATA_DIR", &self.state);
        cmd.current_dir(&self.root);
        cmd
    }

    fn out(&self, args: &[&str]) -> Output {
        self.tug().args(args).output().unwrap()
    }

    fn ok(&self, args: &[&str]) -> String {
        let out = self.out(args);
        assert!(
            out.status.success(),
            "tugtool {args:?} failed: {}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8_lossy(&out.stdout).into_owned()
    }

    fn json(&self, args: &[&str]) -> serde_json::Value {
        let mut all = args.to_vec();
        all.push("--json");
        let envelope: serde_json::Value = serde_json::from_str(&self.ok(&all)).unwrap();
        envelope["data"].clone()
    }

    /// What a refused verb says.
    fn refused(&self, args: &[&str]) -> String {
        let out = self.out(args);
        assert!(!out.status.success(), "tugtool {args:?} was not refused");
        String::from_utf8_lossy(&out.stderr).into_owned()
    }

    /// `sketch record` with `args`, over `text` on stdin.
    fn sketch(&self, text: &str, args: &[&str]) -> Output {
        let mut child = self
            .tug()
            .args(["sketch", "record", "--json"])
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        // A refused record may close its stdin before the text is written.
        let _ = child.stdin.take().unwrap().write_all(text.as_bytes());
        child.wait_with_output().unwrap()
    }

    fn sketch_id(out: &Output) -> String {
        assert!(out.status.success(), "{out:?}");
        let sketch: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
        sketch["data"]["id"].as_str().unwrap().to_string()
    }

    /// A cycle named `name` with one sketch, `A`; its id.
    fn cycle(&self, name: &str) -> String {
        let id = self
            .ok(&["cycle", "create", "--name", name])
            .trim()
            .to_string();
        let sketch = Self::sketch_id(&self.sketch(&format!("# Sketch\n\nWant {name}.\n"), &[]));
        self.ok(&["cycle", "add-sketch", &id, &sketch]);
        id
    }

    fn arc_entry(&self, cycle: &str, name: &str, waits: &[&str]) {
        let brief = format!("briefs/{name}.md");
        std::fs::create_dir_all(self.root.join("briefs")).unwrap();
        std::fs::write(
            self.root.join(&brief),
            format!("# {name}\n\n## Exit\n\n**An arc.**\n"),
        )
        .unwrap();
        let mut args = vec![
            "cycle",
            "add-entry",
            cycle,
            "--brief",
            &brief,
            "--from",
            "A",
        ];
        for w in waits {
            args.extend(["--wait", w]);
        }
        self.ok(&args);
    }
}

fn id_of(record: &serde_json::Value) -> String {
    record["id"].as_str().unwrap().to_string()
}

#[test]
fn a_question_is_recorded_tried_answered_and_asked_again() {
    let s = Scratch::new();
    let made = s.json(&[
        "spike",
        "record",
        "Which opens 5,000 articles fast enough?",
        "--name",
        "Database or files",
        "--option",
        "One database",
    ]);
    let id = id_of(&made);
    assert_eq!(made["state"], "open");
    assert_eq!(made["effect"], "blocks");

    s.ok(&[
        "spike",
        "tried",
        &id,
        "--code",
        "Timed both",
        "--file",
        "bench/open.rs",
    ]);
    s.ok(&[
        "spike",
        "option",
        &id,
        "A file each",
        "--found",
        "9 s to open",
        "--drops",
        "4,6",
    ]);
    s.ok(&["spike", "found", &id, "1", "80 ms to open"]);
    s.ok(&["spike", "drops", &id, "1", "7"]);
    assert_eq!(
        s.ok(&["spike", "show", &id]),
        format!(
            "spike {id}  open  blocks  Database or files\n\
             \x20 asks: Which opens 5,000 articles fast enough?\n\
             \x20 tried by code: Timed both, in bench/open.rs\n\
             \x20   1  One database  — 80 ms to open  would drop 7\n\
             \x20   2  A file each  — 9 s to open  would drop 4,6\n"
        )
    );

    assert_eq!(s.json(&["spike", "choose", &id, "1"])["changed"], true);
    assert_eq!(s.json(&["spike", "choose", &id, "1"])["changed"], false);
    assert!(
        s.ok(&["spike", "show", &id])
            .contains("  * 1  One database")
    );
    assert!(
        s.refused(&["spike", "choose", &id, "2"])
            .contains("ask it again first")
    );
    assert_eq!(s.json(&["spike", "ask-again", &id])["state"], "open");
    assert_eq!(s.json(&["spike", "informs", &id])["effect"], "informs");
    assert_eq!(s.json(&["spike", "blocks", &id])["effect"], "blocks");
    assert_eq!(s.json(&["spike", "drop", &id])["state"], "dropped");
    assert!(
        s.refused(&["spike", "choose", &id, "1"])
            .contains("nothing undrops")
    );

    // What was tried is named, and an id nowhere is a third answer.
    assert!(
        s.refused(&["spike", "tried", &id])
            .contains("--mockup or --code")
    );
    assert!(
        s.refused(&["spike", "record", "Why?", "--file", "x.rs"])
            .contains("--mockup or --code")
    );
    assert_eq!(s.out(&["spike", "show", "00000000"]).status.code(), Some(3));
    assert_eq!(s.out(&["spike", "drop", "00000000"]).status.code(), Some(3));
}

#[test]
fn a_session_takes_a_question_by_its_entry_and_leans_without_answering() {
    let s = Scratch::new();
    let cycle = s.cycle("Storage");
    let made = s.json(&[
        "spike", "record", "Disk?", "--option", "Yes", "--cycle", &cycle, "--from", "A",
    ]);
    let id = id_of(&made);
    let at = |n: u32| format!("{cycle}/{n}");
    let taken = s.json(&["spike", "take", &at(1), "--session", "sess-a"]);
    assert_eq!(id_of(&taken), id);
    assert_eq!(taken["changed"], true);
    assert_eq!(taken["taken"]["session"], "sess-a");
    let leans = s.json(&["spike", "lean", &id, "1", "It opens in 40 ms."]);
    assert_eq!(leans["state"], "open");
    assert_eq!(leans["lean"]["option"], 1);
    let shown = s.ok(&["spike", "show", &id]);
    assert!(
        shown.contains("taken up by session sess-a\n  leans to 1: It opens in 40 ms.\n"),
        "{shown}"
    );

    s.arc_entry(&cycle, "store", &["1"]);
    let refused = |n| s.refused(&["spike", "take", &at(n), "--session", "sess-a"]);
    assert!(refused(2).contains("is not a spike"));
    assert!(refused(9).contains("has no entry 9"));
}

#[test]
fn items_are_added_checked_dropped_and_put_back() {
    let s = Scratch::new();
    let made = s.json(&[
        "checklist",
        "record",
        "Before the beta",
        "--ordered",
        "--item",
        "Read offline",
        "--item",
        "Read on a plane",
    ]);
    let id = id_of(&made);
    assert!(
        s.refused(&["checklist", "check", &id, "2"])
            .contains("item 1 comes first")
    );
    s.ok(&["checklist", "unordered", &id]);
    s.ok(&["checklist", "check", &id, "2"]);
    s.ok(&["checklist", "add", &id, "Ask Sam", "Thank Sam"]);
    s.ok(&["checklist", "drop", &id, "3"]);
    assert_eq!(
        s.ok(&["checklist", "ordered", &id]),
        format!(
            "checklist {id}  open  2/4 checked  Before the beta  in order\n\
             \x20 [ ] 1  Read offline\n\
             \x20 [x] 2  Read on a plane\n\
             \x20 [-] 3  Ask Sam  dropped\n\
             \x20 [ ] 4  Thank Sam\n"
        )
    );
    s.ok(&["checklist", "put-back", &id, "3"]);
    for n in ["1", "3", "4"] {
        s.ok(&["checklist", "check", &id, n]);
    }
    assert_eq!(s.json(&["checklist", "show", &id])["state"], "settled");

    // Dropping the list is said in full: a bare drop names no item.
    assert!(!s.out(&["checklist", "drop", &id]).status.success());
    assert!(
        s.refused(&["checklist", "drop", &id, "--all"])
            .contains("is finished")
    );
    s.ok(&["checklist", "add", &id, "One more"]);
    assert_eq!(
        s.json(&["checklist", "drop", &id, "--all"])["state"],
        "dropped"
    );
    assert_eq!(
        s.out(&["checklist", "show", "00000000"]).status.code(),
        Some(3)
    );
}

#[test]
fn a_sketch_recorded_for_an_item_settles_it() {
    let s = Scratch::new();
    let list = id_of(&s.json(&[
        "checklist",
        "record",
        "Bugs",
        "--standing",
        "--item",
        "Sync is slow",
        "--item",
        "Typo",
    ]));
    let first = format!("{list}/1");
    let sketch = Scratch::sketch_id(&s.sketch("# Sketch\n\nWant sync.\n", &["--item", &first]));
    let shown = s.json(&["checklist", "show", &list]);
    assert_eq!(shown["items"][0]["state"], "sketched");
    assert_eq!(shown["items"][0]["sketch"], sketch.as_str());
    assert_eq!(shown["state"], "standing");

    // A new version of that sketch may name the item again.
    let again = s.sketch(
        "# Sketch\n\nWant faster sync.\n",
        &["--id", &sketch, "--item", &first],
    );
    assert_eq!(Scratch::sketch_id(&again), sketch);

    // An item that cannot take a sketch is refused before one is written.
    s.ok(&["checklist", "check", &list, "2"]);
    let before = s.ok(&["sketch", "list"]);
    for item in [&first, &format!("{list}/2"), &format!("{list}/9"), &list] {
        let out = s.sketch("# Sketch\n\nAnother.\n", &["--item", item]);
        assert!(!out.status.success(), "{item}");
    }
    assert_eq!(s.ok(&["sketch", "list"]), before);
}

#[test]
fn cycle_show_list_and_check_read_both_kinds() {
    let s = Scratch::new();
    let cycle = s.cycle("Library");
    s.arc_entry(&cycle, "reader", &[]);
    let spike = s.json(&[
        "spike",
        "record",
        "One database?",
        "--option",
        "Yes",
        "--cycle",
        &cycle,
        "--wait",
        "1",
        "--from",
        "A",
        "--note",
        "ask Sam",
    ]);
    let question = id_of(&spike);
    assert_eq!(spike["entry"]["n"], 2);
    assert_eq!(spike["entry"]["state"], "waiting");
    let list = id_of(&s.json(&["checklist", "record", "Before the beta", "--item", "Read"]));
    let placed = s.json(&[
        "checklist",
        "place",
        &list,
        &cycle,
        "--from",
        "A",
        "--wait",
        "2",
    ]);
    assert_eq!(placed["entry"]["n"], 3);
    s.arc_entry(&cycle, "sync", &["2"]);

    let text = s.ok(&["cycle", "show", &cycle]);
    assert!(
        text.starts_with(&format!(
            "{cycle}  Library  0/2 landed, 1 open question, 0/1 checked\n"
        )),
        "{text}"
    );
    assert!(
        text.contains(&format!(
            "  2  waiting  spike {question}  One database?  blocks  waits 1  from A  — ask Sam\n"
        )),
        "{text}"
    );
    assert!(
        text.contains(&format!(
            "  3  waiting  checklist {list}  Before the beta  0/1 checked  waits 2  from A\n"
        )),
        "{text}"
    );
    assert!(
        s.ok(&["cycle", "list"])
            .contains("0/2, 1 open question, 0/1 checked  Library"),
    );

    // The answer suggests, and only the user's drop or keep settles it.
    s.ok(&["spike", "drops", &question, "1", "4"]);
    s.ok(&["spike", "choose", &question, "1"]);
    let text = s.ok(&["cycle", "show", &cycle]);
    assert!(text.contains("0/2 landed, 0/1 checked\n"), "{text}");
    assert!(
        text.contains(&format!(
            "  2  answered  spike {question}  One database?: Yes"
        )),
        "{text}"
    );
    let offer = format!(
        "its answer suggests dropping 4: `tugtool cycle drop {cycle} 4`, or `tugtool spike keep {question} 4`"
    );
    assert!(text.contains(&offer), "{text}");
    assert!(s.ok(&["spike", "show", &question]).contains(&offer));
    s.ok(&["spike", "keep", &question, "4"]);
    assert!(!s.ok(&["cycle", "show", &cycle]).contains("suggests"));
    s.ok(&["checklist", "check", &list, "1"]);
    assert!(s.ok(&["cycle", "show", &cycle]).contains("  3  settled"));

    assert!(
        s.ok(&["cycle", "check"])
            .starts_with("every cycle on this machine is whole")
    );

    // One that cannot be placed is still recorded, and says so.
    let said = s.refused(&["spike", "record", "Which font?", "--cycle", &cycle]);
    assert!(
        said.contains("is recorded, but it is on no cycle"),
        "{said}"
    );
    assert!(
        s.refused(&["checklist", "place", &list, &cycle, "--from", "A"])
            .contains("is already entry 3")
    );

    // The filters read where each stands.
    let titles = |args: &[&str]| -> Vec<String> {
        s.json(args)
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r["question"].as_str().unwrap().to_string())
            .collect()
    };
    assert_eq!(titles(&["spike", "list"]).len(), 2);
    assert_eq!(titles(&["spike", "find", "--loose"]), ["Which font?"]);
    assert_eq!(titles(&["spike", "find", "--open"]), ["Which font?"]);
    assert_eq!(
        titles(&["spike", "find", "--cycle", &cycle]),
        ["One database?"]
    );
    let row = s.ok(&["checklist", "find", "--cycle", &cycle]);
    assert_eq!(
        row,
        format!("{list}  settled   1/1  {cycle}/3  Before the beta\n")
    );
    assert_eq!(s.ok(&["checklist", "find", "--loose"]), "");
}

#[test]
fn work_open_lists_open_questions_and_unfinished_lists_with_their_waits() {
    let s = Scratch::new();
    let cycle = s.cycle("Library");
    s.arc_entry(&cycle, "reader", &[]);
    let question = id_of(&s.json(&[
        "spike",
        "record",
        "One database?",
        "--informs",
        "--cycle",
        &cycle,
        "--wait",
        "1",
        "--from",
        "A",
    ]));
    let list = id_of(&s.json(&[
        "checklist",
        "record",
        "Beta",
        "--item",
        "Read",
        "--item",
        "Write",
        "--cycle",
        &cycle,
        "--from",
        "A",
    ]));
    s.arc_entry(&cycle, "sync", &["2", "3"]);
    let loose = id_of(&s.json(&["spike", "record", "Which font?"]));
    let bugs = id_of(&s.json(&[
        "checklist",
        "record",
        "Bugs",
        "--standing",
        "--item",
        "Typo",
    ]));
    s.ok(&["checklist", "record", "Someday", "--standing"]);
    let gone = id_of(&s.json(&["spike", "record", "Never mind?"]));
    s.ok(&["spike", "drop", &gone]);
    let later = s.cycle("Later");
    s.arc_entry(&later, "export", &[]);
    s.ok(&["cycle", "shelve", &later]);

    let work = s.json(&["work", "open"]);
    let rows: Vec<[&str; 4]> = work["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| ["kind", "what", "state", "detail"].map(|k| i[k].as_str().unwrap_or_default()))
        .collect();
    assert_eq!(
        rows,
        [
            ["entry", "briefs/reader.md", "ready", ""],
            ["spike", "One database?", "waiting", "informs"],
            ["checklist", "Beta", "ready", "2 left"],
            ["entry", "briefs/sync.md", "waiting", ""],
            ["spike", "Which font?", "open", "blocks"],
            ["checklist", "Bugs", "open", "1 left, standing"],
            // What is set aside comes after everything else.
            ["entry", "briefs/export.md", "ready", ""],
        ],
        "{work:#}"
    );
    let items = &work["items"];
    assert_eq!(items[1]["record"], question.as_str());
    assert_eq!(
        items[1]["blocked_on"],
        serde_json::json!(["waits on entry 1 briefs/reader.md (ready)"])
    );
    assert_eq!(items[2]["record"], list.as_str());
    assert_eq!(
        items[3]["blocked_on"],
        serde_json::json!([
            "waits on what entry 2 One database? waits on, since it only informs",
            "waits on entry 3 Beta (ready)"
        ])
    );
    assert_eq!(work["doubts"], serde_json::json!([]));

    let text = s.ok(&["work", "open"]);
    assert!(
        text.contains(&format!("One database?  informs  spike {question}\n")),
        "{text}"
    );
    assert!(
        text.contains(&format!("Which font?  blocks  spike {loose}\n")),
        "{text}"
    );
    assert!(
        text.contains(&format!("Bugs  1 left, standing  checklist {bugs}\n")),
        "{text}"
    );
}
