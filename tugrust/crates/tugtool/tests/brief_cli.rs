//! `tugtool brief dir` — where a brief is written, and what answers when the
//! setting is missing, empty, or points somewhere else.
//!
//! Every case is a real spawn against a real project directory, because the
//! whole verb is resolution: the project root, the instance's tugbank, the
//! template. A test that called the resolver directly would prove the part
//! that never breaks.
//!
//! Two environment facts shape these tests. `TUG_DATA_DIR` is the isolation —
//! `common/mod.rs` scrubs the ambient session and nothing else, deliberately —
//! and the project path must be **canonicalized** before any assertion: a
//! `tempfile` directory lives under `/var/folders/…` on macOS, `/var` is a
//! symlink to `/private/var`, and `find_project_root()` starts from
//! `std::env::current_dir()`, which reports the resolved spelling.

mod common;
use common::tugtool;

use std::fs;
use std::path::{Path, PathBuf};

use tempfile::TempDir;
use tugcore::instance::Paths;
use tugcore::test_fixtures::git::{GitFixture, git};

/// A project that declares itself with a `.tugtool/` directory and no git.
fn project() -> (TempDir, PathBuf) {
    let dir = tempfile::tempdir().expect("tempdir");
    fs::create_dir_all(dir.path().join(".tugtool")).expect("mkdir .tugtool");
    let canonical = dir.path().canonicalize().expect("canonicalize");
    (dir, canonical)
}

/// A data directory holding one instance's tugbank, seeded in-process the way
/// the app's own settings write would. `TUG_DATA_DIR` names the directory the
/// `Tug/` root is made under, so the instance path starts there.
fn seed_tugbank(data_dir: &Path, instance: &str, template: &str) -> PathBuf {
    let db = data_dir
        .join("Tug")
        .join("instances")
        .join(instance)
        .join("tugbank.db");
    fs::create_dir_all(db.parent().unwrap()).expect("mkdir instance dir");
    let store = tugbank_core::DefaultsStore::open(&db).expect("open tugbank");
    store
        .domain("dev.tugapp.app")
        .expect("domain")
        .set("briefs-path", tugbank_core::Value::String(template.into()))
        .expect("set briefs-path");
    db
}

fn stdout_of(output: &std::process::Output) -> String {
    String::from_utf8_lossy(&output.stdout).trim().to_string()
}

#[test]
fn with_no_instance_the_answer_is_the_projects_own_briefs() {
    let (dir, proj) = project();
    let out = tugtool()
        .current_dir(dir.path())
        .args(["brief", "dir"])
        .output()
        .expect("spawn");
    assert!(out.status.success(), "brief dir exits 0");
    assert_eq!(stdout_of(&out), proj.join("briefs").display().to_string());

    let out = tugtool()
        .current_dir(dir.path())
        .args(["--json", "brief", "dir"])
        .output()
        .expect("spawn");
    let json: serde_json::Value = serde_json::from_slice(&out.stdout).expect("json");
    assert_eq!(json["data"]["source"], "default");
    assert_eq!(json["data"]["exists"], false);
    assert_eq!(json["data"]["template"], "{project_dir}/briefs");
}

#[test]
fn ensure_creates_the_directory() {
    let (dir, proj) = project();
    let out = tugtool()
        .current_dir(dir.path())
        .args(["--json", "brief", "dir", "--ensure"])
        .output()
        .expect("spawn");
    assert!(out.status.success(), "brief dir --ensure exits 0");
    let json: serde_json::Value = serde_json::from_slice(&out.stdout).expect("json");
    assert_eq!(json["data"]["exists"], true);
    assert!(proj.join("briefs").is_dir(), "the directory is on disk");
}

#[test]
fn a_stored_template_moves_the_directory() {
    let (dir, proj) = project();
    let data = tempfile::tempdir().expect("data dir");
    seed_tugbank(data.path(), "brief-test", "{project_dir}/docs/briefs");

    let out = tugtool()
        .current_dir(dir.path())
        .env("TUG_DATA_DIR", data.path())
        .env("TUG_INSTANCE_ID", "brief-test")
        .args(["--json", "brief", "dir"])
        .output()
        .expect("spawn");
    let json: serde_json::Value = serde_json::from_slice(&out.stdout).expect("json");
    assert_eq!(json["data"]["source"], "setting");
    assert_eq!(
        json["data"]["dir"],
        proj.join("docs/briefs").display().to_string()
    );
}

#[test]
fn an_instance_with_no_database_is_a_default_and_creates_nothing() {
    let (dir, proj) = project();
    let data = tempfile::tempdir().expect("data dir");
    let db = data.path().join("Tug/instances/brief-test/tugbank.db");

    let out = tugtool()
        .current_dir(dir.path())
        .env("TUG_DATA_DIR", data.path())
        .env("TUG_INSTANCE_ID", "brief-test")
        .args(["--json", "brief", "dir"])
        .output()
        .expect("spawn");
    let json: serde_json::Value = serde_json::from_slice(&out.stdout).expect("json");
    assert_eq!(json["data"]["source"], "default");
    assert_eq!(
        json["data"]["dir"],
        proj.join("briefs").display().to_string()
    );
    assert!(!db.exists(), "a read never brings a tugbank into being");
}

#[test]
fn an_empty_value_is_unset() {
    let (dir, proj) = project();
    let data = tempfile::tempdir().expect("data dir");
    seed_tugbank(data.path(), "brief-test", "");

    let out = tugtool()
        .current_dir(dir.path())
        .env("TUG_DATA_DIR", data.path())
        .env("TUG_INSTANCE_ID", "brief-test")
        .args(["--json", "brief", "dir"])
        .output()
        .expect("spawn");
    let json: serde_json::Value = serde_json::from_slice(&out.stdout).expect("json");
    assert_eq!(json["data"]["source"], "default");
    assert_eq!(
        json["data"]["dir"],
        proj.join("briefs").display().to_string()
    );
}

#[test]
fn an_absolute_template_is_one_directory_for_every_project() {
    let (dir, _proj) = project();
    let data = tempfile::tempdir().expect("data dir");
    let elsewhere = tempfile::tempdir().expect("elsewhere");
    let all = elsewhere.path().canonicalize().expect("canonicalize");
    seed_tugbank(data.path(), "brief-test", &all.display().to_string());

    let out = tugtool()
        .current_dir(dir.path())
        .env("TUG_DATA_DIR", data.path())
        .env("TUG_INSTANCE_ID", "brief-test")
        .args(["--json", "brief", "dir"])
        .output()
        .expect("spawn");
    let json: serde_json::Value = serde_json::from_slice(&out.stdout).expect("json");
    assert_eq!(json["data"]["source"], "setting");
    assert_eq!(json["data"]["dir"], all.display().to_string());
}

/// A git checkout and a data directory of its own, for the verbs that keep a
/// brief's record.
fn checkout() -> (TempDir, TempDir, PathBuf, PathBuf) {
    let repo_dir = tempfile::tempdir().unwrap();
    let state_dir = tempfile::tempdir().unwrap();
    let root = repo_dir.path().canonicalize().unwrap();
    let state = state_dir.path().canonicalize().unwrap();
    GitFixture::init(&root);
    fs::write(root.join("a.txt"), "base\n").unwrap();
    git(&root, &["add", "-A"]);
    git(&root, &["commit", "-q", "-m", "base"]);
    (repo_dir, state_dir, root, state)
}

fn in_checkout(state: &Path, root: &Path, args: &[&str]) -> std::process::Output {
    tugtool()
        .env("TMPDIR", state)
        .env("TUG_DATA_DIR", state)
        .current_dir(root)
        .args(args)
        .output()
        .unwrap()
}

#[test]
fn record_writes_the_id_line_and_show_reads_the_record_back() {
    let (_repo, _state, root, state) = checkout();
    fs::create_dir_all(root.join("briefs")).unwrap();
    fs::write(
        root.join("briefs/store.md"),
        "# The brief store\n\nFound.\n",
    )
    .unwrap();

    let out = in_checkout(&state, &root, &["brief", "record", "briefs/store.md"]);
    assert!(out.status.success(), "{out:?}");
    let id = stdout_of(&out);
    assert_eq!(id.len(), 8, "an id: {id}");
    let text = fs::read_to_string(root.join("briefs/store.md")).unwrap();
    assert_eq!(
        text.lines().next(),
        Some(format!("<!-- tug-brief: {id} -->").as_str())
    );

    git(&root, &["add", "-A"]);
    git(&root, &["commit", "-q", "-m", "brief"]);
    let sha = git(&root, &["rev-parse", "HEAD"]).trim().to_string();

    let shown = in_checkout(&state, &root, &["brief", "show", &id, "--json"]);
    assert!(shown.status.success(), "{shown:?}");
    let data: serde_json::Value = serde_json::from_slice(&shown.stdout).unwrap();
    let data = &data["data"];
    assert_eq!(data["id"], id.as_str());
    assert_eq!(data["path"], "briefs/store.md");
    assert_eq!(data["title"], "The brief store");
    assert_eq!(data["sketches"], serde_json::json!([]));
    assert_eq!(data["versions"][0]["sha"], sha.as_str(), "{data}");

    let by_path = in_checkout(&state, &root, &["brief", "show", "briefs/store.md"]);
    assert!(stdout_of(&by_path).starts_with(&format!("{id}  briefs/store.md")));

    let listed = in_checkout(&state, &root, &["brief", "list"]);
    assert!(stdout_of(&listed).starts_with(&id), "{listed:?}");

    let absent = in_checkout(&state, &root, &["brief", "show", "00ff00ff"]);
    assert_eq!(absent.status.code(), Some(3), "{absent:?}");
    let missing = in_checkout(&state, &root, &["brief", "record", "briefs/none.md"]);
    assert!(!missing.status.success(), "no file, no record");

    // A proposal is about the sketch the brief came from, so one with no
    // sketch is refused.
    let unsketched = in_checkout(
        &state,
        &root,
        &[
            "brief",
            "record",
            "briefs/store.md",
            "--propose",
            "It stands apart.",
        ],
    );
    assert!(!unsketched.status.success(), "{unsketched:?}");
}

#[test]
fn a_refused_record_leaves_the_brief_and_its_store_alone() {
    let (_repo, _state, root, state) = checkout();
    fs::create_dir_all(root.join("briefs")).unwrap();
    fs::write(root.join("briefs/new.md"), "# New\n").unwrap();
    let refusals: [&[&str]; 3] = [
        &["--sketch", "00ff00ff", "--name", "C"],
        &["--propose", "It stands apart."],
        &["--wait", "brief:00ff00ff"],
    ];
    for flags in refusals {
        let args = [&["brief", "record", "briefs/new.md"], flags].concat();
        let out = in_checkout(&state, &root, &args);
        assert_eq!(out.status.code(), Some(3), "{flags:?}: {out:?}");
        assert_eq!(
            fs::read_to_string(root.join("briefs/new.md")).unwrap(),
            "# New\n",
            "{flags:?}"
        );
        let listed = in_checkout(&state, &root, &["brief", "list"]);
        assert!(!stdout_of(&listed).contains("new.md"), "{listed:?}");
    }
}

#[test]
fn a_brief_in_another_project_goes_on_this_projects_cycle() {
    let (_repo, _state, root, state) = checkout();
    let (_other_repo, _other_state, other, _) = checkout();
    for (dir, name) in [(&root, "mine"), (&other, "theirs"), (&other, "bare")] {
        fs::create_dir_all(dir.join("briefs")).unwrap();
        fs::write(dir.join(format!("briefs/{name}.md")), format!("# {name}\n")).unwrap();
    }
    let run = |dir: &Path, args: &[&str]| {
        let out = in_checkout(&state, dir, args);
        assert!(out.status.success(), "{args:?}: {out:?}");
        stdout_of(&out)
    };
    let drawn = root.join(".tug/arcs/drawn");
    fs::create_dir_all(&drawn).unwrap();
    fs::write(drawn.join("sketch.md"), "# Both\n\nWork in both.\n").unwrap();
    let sketch = run(&root, &["sketch", "record", "drawn"]);
    let sketch = sketch.split_whitespace().nth(1).unwrap();
    let at = |name: &str| {
        other
            .join(format!("briefs/{name}.md"))
            .display()
            .to_string()
    };

    let theirs = run(
        &root,
        &[
            "brief",
            "record",
            &at("theirs"),
            "--sketch",
            sketch,
            "--name",
            "Both",
        ],
    );
    run(
        &root,
        &[
            "brief",
            "record",
            "briefs/mine.md",
            "--sketch",
            sketch,
            "--wait",
            "1",
        ],
    );
    // One put on no cycle is recorded in its own project too.
    let bare = run(&root, &["brief", "record", &at("bare")]);

    let here = run(&root, &["brief", "list"]);
    let there = run(&other, &["brief", "list"]);
    assert!(!here.contains(&theirs) && !here.contains(&bare), "{here}");
    assert!(there.contains(&theirs) && there.contains(&bare), "{there}");
    let text = fs::read_to_string(at("theirs")).unwrap();
    assert!(
        text.starts_with(&format!("<!-- tug-brief: {theirs} -->")),
        "{text}"
    );

    let cycles: serde_json::Value =
        serde_json::from_str(&run(&root, &["--json", "cycle", "list"])).unwrap();
    let cycle = cycles.to_string();
    let id = cycle.split("\"id\":\"").nth(1).unwrap()[..8].to_string();
    let shown = run(&root, &["cycle", "show", &id]);
    let line = format!("briefs/theirs.md  in {}", other.display());
    assert!(shown.contains(&line), "{shown}");
    assert!(shown.contains("briefs/mine.md  waits 1"), "{shown}");
    run(
        &root,
        &["cycle", "queue", "theirs-arc", "--brief", &at("theirs")],
    );
    let placed = run(&other, &["brief", "show", &theirs]);
    let line = format!("entry     {id}  1  in {}", root.display());
    assert!(placed.contains(&line), "{placed}");

    let gone = in_checkout(&state, &root, &["brief", "record", &at("gone")]);
    assert_eq!(gone.status.code(), Some(3), "{gone:?}");
}

#[test]
fn merge_folds_a_worktree_record_into_its_twin_and_show_follows_the_stray() {
    let (_repo, _state, root, state) = checkout();
    fs::create_dir_all(root.join("briefs")).unwrap();
    fs::write(root.join("briefs/frames.md"), "# Frames\n\nFound.\n").unwrap();
    fs::write(root.join("briefs/other.md"), "# Other\n\nFound.\n").unwrap();
    let keep = stdout_of(&in_checkout(
        &state,
        &root,
        &["brief", "record", "briefs/frames.md"],
    ));
    let other = stdout_of(&in_checkout(
        &state,
        &root,
        &["brief", "record", "briefs/other.md"],
    ));

    // A record made under a worktree path, before such a path was read in
    // its own tree.
    let store =
        tugtool_core::paths::project_state_dir_at(&Paths::under(&state), &root).join("briefs");
    let mut stray: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(store.join(&keep).join("brief.json")).unwrap())
            .unwrap();
    stray["id"] = "0000aaaa".into();
    stray["path"] = ".tug/worktrees/rig/briefs/frames.md".into();
    stray["paths"] = serde_json::json!([
        {"path": ".tug/worktrees/rig/briefs/frames.md", "at": "2026-12-05T03:04:00Z"}
    ]);
    fs::create_dir_all(store.join("0000aaaa")).unwrap();
    fs::write(
        store.join("0000aaaa/brief.json"),
        serde_json::to_string_pretty(&stray).unwrap(),
    )
    .unwrap();

    let refused = in_checkout(&state, &root, &["brief", "merge", "0000aaaa", &other]);
    assert!(!refused.status.success(), "{refused:?}");
    assert!(
        String::from_utf8_lossy(&refused.stderr).contains("not one brief's two records"),
        "{refused:?}"
    );

    let merged = in_checkout(
        &state,
        &root,
        &["--json", "brief", "merge", "0000aaaa", &keep],
    );
    assert!(merged.status.success(), "{merged:?}");
    let data: serde_json::Value = serde_json::from_slice(&merged.stdout).unwrap();
    assert_eq!(data["data"]["keep"], keep.as_str());
    assert_eq!(
        data["data"]["paths_added"],
        serde_json::json!([".tug/worktrees/rig/briefs/frames.md"])
    );

    let shown = in_checkout(&state, &root, &["brief", "show", "0000aaaa", "--json"]);
    assert!(shown.status.success(), "{shown:?}");
    let shown: serde_json::Value = serde_json::from_slice(&shown.stdout).unwrap();
    assert_eq!(shown["data"]["id"], keep.as_str());
    assert_eq!(shown["data"]["path"], "briefs/frames.md");
    let listed = stdout_of(&in_checkout(&state, &root, &["brief", "list"]));
    assert!(!listed.contains("0000aaaa"), "{listed}");
}

#[test]
fn settle_is_shown_and_listed_and_unrecorded_names_the_files_with_no_record() {
    let (_repo, _state, root, state) = checkout();
    fs::create_dir_all(root.join("briefs")).unwrap();
    fs::write(
        root.join("briefs/store.md"),
        "# The brief store\n\n## Exit\n\n**An arc.** Drawn first.\n",
    )
    .unwrap();
    fs::write(root.join("briefs/older.md"), "# An older brief\n").unwrap();
    fs::write(root.join("briefs/oldest.md"), "# The oldest brief\n").unwrap();

    let unrecorded = |json: bool| {
        let args: &[&str] = if json {
            &["--json", "brief", "list", "--unrecorded"]
        } else {
            &["brief", "list", "--unrecorded"]
        };
        in_checkout(&state, &root, args)
    };
    assert_eq!(
        stdout_of(&unrecorded(false)),
        "briefs/older.md\nbriefs/oldest.md\nbriefs/store.md"
    );

    let id = stdout_of(&in_checkout(
        &state,
        &root,
        &["brief", "record", "briefs/store.md"],
    ));
    let out = unrecorded(true);
    assert!(out.status.success(), "{out:?}");
    let data: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(
        data["data"]["unrecorded"],
        serde_json::json!(["briefs/older.md", "briefs/oldest.md"])
    );
    assert_eq!(
        data["data"]["dir"],
        root.join("briefs").display().to_string()
    );

    let shown = stdout_of(&in_checkout(&state, &root, &["brief", "show", &id]));
    assert!(shown.contains("outcome   open\n"), "{shown}");
    assert!(shown.contains("exit      arc"), "{shown}");

    let settled = in_checkout(
        &state,
        &root,
        &[
            "brief",
            "settle",
            "briefs/store.md",
            "replaced",
            "--by",
            "store-two",
        ],
    );
    assert!(settled.status.success(), "{settled:?}");
    assert_eq!(
        stdout_of(&settled),
        format!("{id}  briefs/store.md  replaced by arc:store-two")
    );
    let shown = stdout_of(&in_checkout(&state, &root, &["brief", "show", &id]));
    assert!(
        shown.contains("outcome   replaced by arc:store-two"),
        "{shown}"
    );

    let listed = in_checkout(&state, &root, &["--json", "brief", "list"]);
    let data: serde_json::Value = serde_json::from_slice(&listed.stdout).unwrap();
    assert_eq!(data["data"][0]["outcome"], "replaced");
    assert_eq!(data["data"][0]["derived"], false);
    assert_eq!(data["data"][0]["exit"], "arc");
    let listed = stdout_of(&in_checkout(&state, &root, &["brief", "list"]));
    assert_eq!(
        listed,
        format!("{id}  briefs/store.md  replaced  The brief store")
    );

    let refused = in_checkout(
        &state,
        &root,
        &["brief", "settle", &id, "done", "--by", "x1"],
    );
    assert!(!refused.status.success(), "done names no replacement");
    let absent = in_checkout(&state, &root, &["brief", "settle", "00ff00ff", "done"]);
    assert_eq!(absent.status.code(), Some(3), "{absent:?}");
}
