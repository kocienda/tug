//! `tugtool arc verify` end to end, against a synthesized project that is not
//! Tug.
//!
//! The declared commands are `true`, `false`, and `printf` — a test that ran a
//! real build would be testing the build tool rather than the runner. What is
//! under test is the resolution, the refusal, the exit codes, and the receipt.

mod common;
use common::tugtool;
use tugcore::test_fixtures::git::{GitFixture, git};

use std::path::Path;
use std::process::{Command, Output};

fn tug(tmp: &Path) -> Command {
    let mut cmd = tugtool();
    cmd.env_remove("TUG_INSTANCE_ID");
    cmd.env_remove("TUG_SESSION_ID");
    cmd.env("TMPDIR", tmp);
    cmd.env("TUG_DATA_DIR", tmp.join("state"));
    cmd
}

/// A project with an arc whose worktree carries `config`, and whose one round
/// touches `files`.
fn project(root: &Path, config: &str, files: &[(&str, &str)]) -> std::path::PathBuf {
    GitFixture::init(root);
    std::fs::create_dir_all(root.join(".tugtool")).unwrap();
    std::fs::write(root.join(".tugtool/config.toml"), config).unwrap();
    std::fs::write(root.join("seed.txt"), "base\n").unwrap();
    git(root, &["add", "-A"]);
    git(root, &["commit", "-m", "base"]);

    let worktree = root.join(".tug/worktrees/demo");
    git(
        root,
        &[
            "worktree",
            "add",
            "-q",
            "-b",
            "tugarc/demo",
            worktree.to_str().unwrap(),
        ],
    );
    git(root, &["config", "branch.tugarc/demo.tugbase", "main"]);

    for (path, body) in files {
        let full = worktree.join(path);
        if let Some(parent) = full.parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        std::fs::write(full, body).unwrap();
    }
    if !files.is_empty() {
        git(&worktree, &["add", "-A"]);
        git(&worktree, &["commit", "-m", "round"]);
    }
    worktree
}

fn verify(tmp: &Path, root: &Path, args: &[&str]) -> Output {
    tug(tmp)
        .args(["arc", "verify", "demo"])
        .args(args)
        .current_dir(root)
        .output()
        .expect("failed to run tugtool arc verify")
}

fn stdout_of(output: &Output) -> String {
    String::from_utf8_lossy(&output.stdout).to_string()
}

const TWO_SURFACES: &str = "[[tugtool.arc.surface]]\nname = \"src\"\npaths = [\"src/\"]\ncheck = [\"true\"]\n\n[[tugtool.arc.surface]]\nname = \"docs\"\npaths = [\"docs/\"]\ncheck = []\n";

#[test]
fn a_green_run_names_both_counts_and_exits_zero() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("repo");
    std::fs::create_dir_all(&root).unwrap();
    project(
        &root,
        TWO_SURFACES,
        &[("src/a.rs", "a\n"), ("docs/b.md", "b\n")],
    );

    let output = verify(tmp.path(), &root, &[]);
    let text = stdout_of(&output);
    assert_eq!(output.status.code(), Some(0), "a green run exits 0: {text}");
    assert!(
        text.contains("1 surfaces checked · 1 claimed unchecked"),
        "the receipt must count the two kinds apart: {text}"
    );
    assert!(text.contains("TUG-VERIFY-RECEIPT: verified"), "{text}");
}

/// A second verify over unchanged bytes relies on the record and says so,
/// and `--fresh` runs the check again.
#[test]
fn a_second_verify_relies_on_the_record_and_fresh_runs_again() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("repo");
    std::fs::create_dir_all(&root).unwrap();
    let counter = tmp.path().join("ran.count");
    let config = format!(
        "[[tugtool.arc.surface]]\nname = \"src\"\npaths = [\"src/\"]\ncheck = [\"echo ran >> '{}'\"]\ninputs = [\"src/\"]\n",
        counter.display()
    );
    project(&root, &config, &[("src/a.rs", "a\n")]);
    let db = tmp.path().join("test_results.db");
    let run = |args: &[&str]| {
        tug(tmp.path())
            .args(["arc", "verify", "demo"])
            .args(args)
            .env("TUG_TEST_RESULTS_DB", &db)
            .current_dir(&root)
            .output()
            .expect("failed to run tugtool arc verify")
    };
    let runs = || {
        std::fs::read_to_string(&counter)
            .map(|t| t.lines().count())
            .unwrap_or(0)
    };

    let first = run(&[]);
    assert_eq!(first.status.code(), Some(0), "{}", stdout_of(&first));
    assert_eq!(runs(), 1);

    let second = run(&[]);
    let text = stdout_of(&second);
    assert_eq!(second.status.code(), Some(0), "{text}");
    assert_eq!(runs(), 1, "the second verify ran nothing: {text}");
    assert!(text.contains("ok (relied on the record)"), "{text}");
    assert!(text.contains("green on record"), "{text}");
    assert!(
        text.contains("TUG-VERIFY-RECEIPT: verified")
            && text.contains("0 surfaces checked · 0 claimed unchecked · 1 relied on the record"),
        "{text}"
    );

    let fresh = run(&["--fresh"]);
    let text = stdout_of(&fresh);
    assert_eq!(fresh.status.code(), Some(0), "{text}");
    assert_eq!(runs(), 2, "--fresh runs every check: {text}");
    assert!(!text.contains("relied"), "{text}");
}

#[test]
fn an_unclaimed_path_refuses_before_anything_runs() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("repo");
    std::fs::create_dir_all(&root).unwrap();
    // The declared command would leave a sentinel behind, so "nothing ran" is
    // asserted against the filesystem rather than against the absence of text.
    let worktree = project(
        &root,
        "[[tugtool.arc.surface]]\nname = \"src\"\npaths = [\"src/\"]\ncheck = [\"touch ran.sentinel\"]\n",
        &[("src/a.rs", "a\n"), ("other/b.ts", "b\n")],
    );

    let output = verify(tmp.path(), &root, &[]);
    let text = stdout_of(&output);
    assert_eq!(output.status.code(), Some(2), "unclaimed exits 2: {text}");
    assert!(
        text.contains("other/b.ts"),
        "the path must be named: {text}"
    );
    assert!(
        text.contains("[[tugtool.arc.surface]]") && text.contains("\"other/\""),
        "the refusal must print a declaration to paste: {text}"
    );
    assert!(
        text.contains("TUG-VERIFY-RECEIPT: unclaimed 1 paths"),
        "{text}"
    );
    assert!(
        !worktree.join("ran.sentinel").exists(),
        "a refusal must run no check at all"
    );
}

/// The first red stops the whole run: every check still running, in any
/// surface, is killed and reads `stopped`, and nothing waiting starts. This
/// reverses the rule that a red ended only its own surface so one report
/// named every failure: a verify is red at its first red, and the time the
/// rest would take is the time it saves.
#[test]
fn the_first_red_stops_the_run() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("repo");
    std::fs::create_dir_all(&root).unwrap();
    let worktree = project(
        &root,
        "[[tugtool.arc.surface]]\nname = \"first\"\npaths = [\"first/\"]\ncheck = [\"false\", { run = \"touch not-reached.sentinel\", alone = true }]\n\n[[tugtool.arc.surface]]\nname = \"second\"\npaths = [\"second/\"]\ncheck = [\"sleep 30 & wait\"]\n",
        &[("first/a.rs", "a\n"), ("second/b.rs", "b\n")],
    );

    let output = verify(tmp.path(), &root, &[]);
    let text = stdout_of(&output);
    assert_eq!(output.status.code(), Some(1), "a red check exits 1: {text}");
    assert!(
        text.contains("TUG-VERIFY-RECEIPT: red 1 surfaces")
            && text.contains("first: `false` (exit 1)"),
        "the receipt must quote the failing command: {text}"
    );
    assert!(
        !worktree.join("not-reached.sentinel").exists(),
        "nothing waiting starts after a red"
    );
    assert!(
        text.contains("second") && text.contains("stopped (another check went red)"),
        "the running surface is stopped and says so: {text}"
    );
}

#[test]
fn a_project_with_no_surfaces_exits_zero_and_says_so() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("repo");
    std::fs::create_dir_all(&root).unwrap();
    project(
        &root,
        "[tugtool.arc]\npost_create = []\n",
        &[("a.rs", "a\n")],
    );

    let output = verify(tmp.path(), &root, &[]);
    let text = stdout_of(&output);
    assert_eq!(output.status.code(), Some(0), "{text}");
    assert!(
        text.contains("TUG-VERIFY-RECEIPT: this project declares no surfaces"),
        "{text}"
    );
}

#[test]
fn an_empty_range_reports_the_range_and_runs_nothing() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("repo");
    std::fs::create_dir_all(&root).unwrap();
    let worktree = project(
        &root,
        "[[tugtool.arc.surface]]\nname = \"src\"\npaths = [\"src/\"]\ncheck = [\"touch ran.sentinel\"]\n",
        &[("src/a.rs", "a\n")],
    );
    let head = git(&worktree, &["rev-parse", "HEAD"]).trim().to_string();

    let output = verify(tmp.path(), &root, &["--base", &head, "--head", &head]);
    let text = stdout_of(&output);
    assert_eq!(output.status.code(), Some(0), "{text}");
    assert!(
        text.contains("TUG-VERIFY-RECEIPT: nothing in range"),
        "{text}"
    );
    assert!(
        !worktree.join("ran.sentinel").exists(),
        "an empty range runs nothing"
    );
}

#[test]
fn paths_reach_the_shell_scoped_to_their_own_surface() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("repo");
    std::fs::create_dir_all(&root).unwrap();
    let worktree = project(
        &root,
        "[[tugtool.arc.surface]]\nname = \"src\"\npaths = [\"src/\"]\ncheck = [\"printf '%s\\\\n' {paths} > out.txt\"]\n\n[[tugtool.arc.surface]]\nname = \"docs\"\npaths = [\"docs/\"]\ncheck = []\n",
        &[
            ("src/a.rs", "a\n"),
            ("src/b.rs", "b\n"),
            ("docs/c.md", "c\n"),
        ],
    );

    let output = verify(tmp.path(), &root, &[]);
    assert_eq!(output.status.code(), Some(0), "{}", stdout_of(&output));
    let written = std::fs::read_to_string(worktree.join("out.txt")).expect("the command ran");
    let lines: Vec<&str> = written.lines().collect();
    assert_eq!(
        lines,
        vec!["src/a.rs", "src/b.rs"],
        "{{paths}} carries this surface's own paths and no others"
    );
}

#[test]
fn the_derived_range_is_the_arcs_own_contribution_and_the_overrides_narrow_it() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("repo");
    std::fs::create_dir_all(&root).unwrap();
    let worktree = project(&root, TWO_SURFACES, &[("src/a.rs", "a\n")]);
    // A second round, so the derived range spans both and an override can
    // name just one.
    std::fs::create_dir_all(worktree.join("docs")).unwrap();
    std::fs::write(worktree.join("docs/second.md"), "second\n").unwrap();
    git(&worktree, &["add", "-A"]);
    git(&worktree, &["commit", "-m", "second round"]);

    let derived: serde_json::Value =
        serde_json::from_str(&stdout_of(&verify(tmp.path(), &root, &["--json"])))
            .expect("valid JSON");
    let merge_base = git(&root, &["merge-base", "main", "tugarc/demo"])
        .trim()
        .to_string();
    let tip = git(&root, &["rev-parse", "tugarc/demo"]).trim().to_string();
    assert_eq!(derived["data"]["base"], merge_base);
    assert_eq!(derived["data"]["head"], tip);
    // Both rounds are in the derived range, so both surfaces are in the run.
    assert_eq!(derived["data"]["surfaces"].as_array().unwrap().len(), 2);

    // Narrowed to the second round alone, only `docs` moved.
    let first = git(&worktree, &["rev-parse", "HEAD~1"]).trim().to_string();
    let narrowed: serde_json::Value = serde_json::from_str(&stdout_of(&verify(
        tmp.path(),
        &root,
        &["--json", "--base", &first, "--head", &tip],
    )))
    .expect("valid JSON");
    let surfaces = narrowed["data"]["surfaces"].as_array().unwrap();
    assert_eq!(surfaces.len(), 1);
    assert_eq!(surfaces[0]["name"], "docs");
}

#[test]
fn json_carries_the_same_verdict_counts_and_receipt_as_the_text() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("repo");
    std::fs::create_dir_all(&root).unwrap();
    project(
        &root,
        TWO_SURFACES,
        &[("src/a.rs", "a\n"), ("docs/b.md", "b\n")],
    );

    let text = stdout_of(&verify(tmp.path(), &root, &[]));
    let receipt = text
        .lines()
        .find(|l| l.starts_with("TUG-VERIFY-RECEIPT:"))
        .expect("the text output closes with a receipt");

    // `--fresh`, so the second run checks what the first checked rather than
    // relying on the record the first wrote: the two outputs are compared
    // over the same kind of run.
    let json: serde_json::Value = serde_json::from_str(&stdout_of(&verify(
        tmp.path(),
        &root,
        &["--json", "--fresh"],
    )))
    .expect("valid JSON");
    assert_eq!(json["command"], "arc verify");
    assert_eq!(json["data"]["verdict"], "verified");
    assert_eq!(json["data"]["checked"], 1);
    assert_eq!(json["data"]["claimed_unchecked"], 1);
    assert_eq!(json["data"]["receipt"], receipt);
}

#[test]
fn a_name_that_is_no_arc_refuses_the_way_status_does() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("repo");
    std::fs::create_dir_all(&root).unwrap();
    project(&root, TWO_SURFACES, &[("src/a.rs", "a\n")]);

    let output = tug(tmp.path())
        .args(["arc", "verify", "ghost"])
        .current_dir(&root)
        .output()
        .unwrap();
    assert_ne!(output.status.code(), Some(0));
    assert!(
        String::from_utf8_lossy(&output.stderr).contains("Arc not found: ghost"),
        "{:?}",
        String::from_utf8_lossy(&output.stderr)
    );
}

/// `arc status` keeps that refusal for a name that is nothing at all, and
/// answers for an arc that is documents and no branch yet, in text and in
/// JSON.
#[test]
fn status_answers_for_a_branchless_arc_and_still_refuses_a_ghost() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("repo");
    std::fs::create_dir_all(&root).unwrap();
    project(&root, TWO_SURFACES, &[("src/a.rs", "a\n")]);
    std::fs::create_dir_all(root.join(".tug/arcs/planning")).unwrap();
    std::fs::write(root.join(".tug/arcs/planning/brief.md"), "# Planning\n").unwrap();

    let ghost = tug(tmp.path())
        .args(["arc", "status", "ghost"])
        .current_dir(&root)
        .output()
        .unwrap();
    assert_ne!(ghost.status.code(), Some(0));
    assert!(
        String::from_utf8_lossy(&ghost.stderr).contains("Arc not found: ghost"),
        "{:?}",
        String::from_utf8_lossy(&ghost.stderr)
    );

    let text = tug(tmp.path())
        .args(["arc", "status", "planning"])
        .current_dir(&root)
        .output()
        .unwrap();
    assert_eq!(
        text.status.code(),
        Some(0),
        "{:?}",
        String::from_utf8_lossy(&text.stderr)
    );
    let text = stdout_of(&text);
    assert!(text.contains("Arc: planning"), "{text}");
    assert!(text.contains("Stage: paperwork"), "{text}");
    assert!(text.contains("Branch: none yet"), "{text}");
    assert!(text.contains("brief.md"), "{text}");

    let json: serde_json::Value = serde_json::from_str(&stdout_of(
        &tug(tmp.path())
            .args(["arc", "status", "planning", "--json"])
            .current_dir(&root)
            .output()
            .unwrap(),
    ))
    .expect("valid JSON");
    assert_eq!(json["command"], "arc status");
    assert_eq!(json["data"]["stage"], "paperwork");
    assert!(json["data"]["branch"].is_null());
    assert!(json["data"]["base_branch"].is_null());
    assert!(json["data"]["worktree"].is_null());
    assert_eq!(json["data"]["rounds"], 0);
    assert_eq!(json["data"]["worktree_dirty"], false);
    assert!(
        json["data"]["documents"]["brief"]
            .as_str()
            .is_some_and(|path| path.ends_with(".tug/arcs/planning/brief.md")),
        "{json}"
    );
}

/// A check the runner table knows runs wrapped: the project declares a
/// `lines` runner and names it as a surface's check, so the verify records
/// the run under its own call id and `test last --call` names the red item
/// — the retrieval path after a tailed verify, without a block to read.
#[test]
fn a_declared_runner_in_a_check_is_wrapped_and_its_red_is_recorded_under_the_call() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("repo");
    std::fs::create_dir_all(&root).unwrap();
    let config = "[[tugtool.arc.surface]]\nname = \"src\"\npaths = [\"src/\"]\ncheck = [\"sh src/run-checks.sh\"]\n\n\
                  [[tugtool.report.runner]]\nmatch = \"sh src/run-checks.sh\"\nkind = \"lines\"\nsuite = \"checks\"\n\
                  item = '^(?P<status>PASS|FAIL) (?P<name>\\S+)'\n";
    project(
        &root,
        config,
        &[
            ("src/a.rs", "a\n"),
            ("src/run-checks.sh", "printf 'PASS a\\nFAIL b\\n'; exit 1\n"),
        ],
    );
    let db = tmp.path().join("test_results.db");

    let output = tug(tmp.path())
        .args(["arc", "verify", "demo"])
        .env("TUG_TEST_RESULTS_DB", &db)
        .env("TUG_TOOL_USE_ID", "toolu_verify")
        .current_dir(&root)
        .output()
        .unwrap();
    let text = stdout_of(&output);
    assert_eq!(
        output.status.code(),
        Some(1),
        "a red check is a red verify: {text}"
    );
    assert!(
        text.contains("PASS a\nFAIL b\n"),
        "the child's output passes through: {text}"
    );
    assert!(
        text.contains("failed (exit 1): sh src/run-checks.sh"),
        "the table reads the declaration, not the wrap: {text}"
    );
    assert!(
        text.contains("src              2       1  red (1 of 2 failed)\n"),
        "the surface row counts the child's tests: {text}"
    );
    assert!(
        text.contains("               first failure: b\n"),
        "the red surface names the test its child recorded: {text}"
    );
    assert!(
        text.contains("tugtool test last --call toolu_verify --failures"),
        "the verify says where every red is recorded: {text}"
    );
    assert!(
        text.contains("TUG-VERIFY-RECEIPT: red 1 surfaces · src: `sh src/run-checks.sh` (exit 1) · first red b"),
        "the receipt names the test: {text}"
    );

    let output = tug(tmp.path())
        .args(["test", "last", "--call", "toolu_verify", "--failures"])
        .env("TUG_TEST_RESULTS_DB", &db)
        .current_dir(&root)
        .output()
        .unwrap();
    assert_eq!(
        stdout_of(&output),
        "checks  (fail) b\n",
        "the wrapped child recorded under the verify's call"
    );
}
