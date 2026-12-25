//! Integration tests for `tugtool file probe`, driving the built binary against
//! a real temp git repo.
//!
//! The verb's whole contract is that it leaves nothing behind, so these assert
//! on the tree after the fact: the bytes, the mtime, the presence or absence of
//! files the patch created, and the absence of a receipt line.

mod common;
use common::tugtool;
use tugcore::test_fixtures::git::{GitFixture, git};

use std::path::{Path, PathBuf};
use std::time::SystemTime;

/// A temp git repo holding one committed file, `src/x.ts`.
fn init_repo() -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    GitFixture::init(&root);
    std::fs::create_dir_all(root.join("src")).unwrap();
    std::fs::write(root.join("src/x.ts"), "const a = 1;\n").unwrap();
    git(&root, &["add", "-A"]);
    git(&root, &["commit", "-q", "-m", "init"]);
    (dir, root)
}

fn write_patch(root: &Path, body: &str) -> PathBuf {
    let path = root.join("p.diff");
    std::fs::write(&path, body).unwrap();
    path
}

/// A diff turning `src/x.ts`'s single line into `const a = 2;`.
const EDIT_PATCH: &str = "\
--- a/src/x.ts
+++ b/src/x.ts
@@ -1 +1 @@
-const a = 1;
+const a = 2;
";

fn probe(root: &Path, args: &[&str]) -> std::process::Output {
    tugtool()
        .current_dir(root)
        .args(["file", "probe"])
        .args(args)
        .output()
        .expect("run tugtool")
}

fn mtime(path: &Path) -> SystemTime {
    std::fs::metadata(path).unwrap().modified().unwrap()
}

/// The restore puts the **bytes** back and deliberately does not put the
/// **mtime** back — it advances it, and says on stdout what it restored.
///
/// This test used to assert the opposite, and the reversal is the point. A
/// rewound mtime kept the relay's status+mtime bracket quiet, and it also
/// told every mtime-driven build system that a source compiled during the
/// probe was older than the artifact built from it — the one staleness
/// direction cargo cannot detect. A probe then left stale rlibs behind a
/// clean-looking tree (2026-09-14). The hint is suppressed by the
/// `restored` declaration now, which is a claim the relay can act on rather
/// than a lie the filesystem has to carry.
#[test]
fn a_probe_shows_the_patched_content_restores_bytes_and_declares_the_restore() {
    let (_dir, root) = init_repo();
    let target = root.join("src/x.ts");
    let patch = write_patch(&root, EDIT_PATCH);
    let before_bytes = std::fs::read(&target).unwrap();
    let before_mtime = mtime(&target);

    // A second of daylight, so a restore that forgot the mtime would show.
    std::thread::sleep(std::time::Duration::from_millis(1100));

    let out = probe(
        &root,
        &["--patch", patch.to_str().unwrap(), "--", "cat", "src/x.ts"],
    );

    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    // The command saw the patch…
    // (the probe's own declaration follows the child's output on the same
    // stream, so this is a prefix rather than the whole of it).
    assert!(
        String::from_utf8_lossy(&out.stdout).starts_with("const a = 2;\n"),
        "{}",
        String::from_utf8_lossy(&out.stdout)
    );
    // …and the tree did not keep it.
    assert_eq!(std::fs::read(&target).unwrap(), before_bytes);
    // The mtime moved FORWARD. `fs::copy` is `fcopyfile` on macOS and carries
    // the snapshot's mtime — the pre-patch one — so the original time comes
    // back through the copy unasked; the restore has to bump it explicitly,
    // and this is the assertion that keeps that bump from being deleted as
    // redundant.
    assert!(
        mtime(&target) > before_mtime,
        "a restored file must not read older than the artifacts built from it"
    );
    // A probe still records nothing — it declares the restore so the relay
    // drops the bracket row it would otherwise mint for that mtime move.
    let stdout = String::from_utf8_lossy(&out.stdout);
    let receipt = stdout
        .lines()
        .find(|l| l.starts_with("TUG-FILE-RECEIPT: "))
        .expect("the restore is declared");
    let payload: serde_json::Value =
        serde_json::from_str(receipt.trim_start_matches("TUG-FILE-RECEIPT: ")).unwrap();
    assert_eq!(
        payload["ops"].as_array().map(Vec::len),
        Some(0),
        "a restore is not an operation to attribute"
    );
    assert_eq!(
        payload["restored"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap().to_owned())
            .collect::<Vec<_>>(),
        vec![std::fs::canonicalize(&target).unwrap().to_string_lossy()],
    );
}

#[test]
fn a_probe_leaves_git_status_exactly_as_it_found_it() {
    let (_dir, root) = init_repo();
    let patch = write_patch(&root, EDIT_PATCH);
    let status = |root: &Path| {
        let out = tugcore::test_fixtures::git::command()
            .arg("-C")
            .arg(root)
            .args(["status", "--porcelain=v2", "--untracked-files=all"])
            .output()
            .unwrap();
        String::from_utf8_lossy(&out.stdout).into_owned()
    };
    let before = status(&root);
    let out = probe(&root, &["--patch", patch.to_str().unwrap(), "--", "true"]);
    assert!(out.status.success());
    assert_eq!(status(&root), before);
}

#[test]
fn pre_existing_uncommitted_work_survives_a_probe() {
    let (_dir, root) = init_repo();
    let target = root.join("src/x.ts");
    // The common case in a working repo: the file is already dirty. A
    // git-based restore would destroy this; a byte snapshot does not.
    std::fs::write(&target, "const a = 1;\n// mine, uncommitted\n").unwrap();
    let mine = std::fs::read(&target).unwrap();
    let patch = write_patch(
        &root,
        "\
--- a/src/x.ts
+++ b/src/x.ts
@@ -1,2 +1,2 @@
-const a = 1;
+const a = 2;
 // mine, uncommitted
",
    );

    let out = probe(&root, &["--patch", patch.to_str().unwrap(), "--", "true"]);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert_eq!(std::fs::read(&target).unwrap(), mine);
}

#[test]
fn a_file_the_patch_creates_is_gone_afterwards() {
    let (_dir, root) = init_repo();
    let patch = write_patch(
        &root,
        "\
--- /dev/null
+++ b/src/new.ts
@@ -0,0 +1 @@
+fresh
",
    );
    let created = root.join("src/new.ts");

    let out = probe(
        &root,
        &[
            "--patch",
            patch.to_str().unwrap(),
            "--",
            "test",
            "-f",
            "src/new.ts",
        ],
    );
    // The command saw the created file…
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    // …and it is not there now.
    assert!(!created.exists());
}

#[test]
fn the_childs_exit_code_is_the_probes_exit_code() {
    let (_dir, root) = init_repo();
    let target = root.join("src/x.ts");
    let before = std::fs::read(&target).unwrap();
    let patch = write_patch(&root, EDIT_PATCH);

    let out = probe(
        &root,
        &[
            "--patch",
            patch.to_str().unwrap(),
            "--",
            "sh",
            "-c",
            "exit 7",
        ],
    );
    assert_eq!(out.status.code(), Some(7));
    // Restore still happened — a failing command is the normal case.
    assert_eq!(std::fs::read(&target).unwrap(), before);
}

/// The call a probe runs under reaches its child under the one name every
/// reporter reads, whichever name the probe itself was handed.
#[test]
fn the_child_runs_under_the_probes_call_id() {
    let (_dir, root) = init_repo();
    let patch = write_patch(&root, EDIT_PATCH);
    let out = tugtool()
        .current_dir(&root)
        .env_remove("TUG_TOOL_USE_ID")
        .env("CLAUDE_CODE_TOOL_USE_ID", "toolu_probe")
        .args(["file", "probe", "--patch", patch.to_str().unwrap(), "--"])
        .args(["sh", "-c", "echo child=$TUG_TOOL_USE_ID"])
        .output()
        .expect("run tugtool");
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(
        String::from_utf8_lossy(&out.stdout).contains("child=toolu_probe"),
        "{}",
        String::from_utf8_lossy(&out.stdout)
    );
}

#[test]
fn a_patch_that_does_not_apply_changes_nothing_and_runs_nothing() {
    let (_dir, root) = init_repo();
    let target = root.join("src/x.ts");
    let before = std::fs::read(&target).unwrap();
    let patch = write_patch(
        &root,
        "\
--- a/src/x.ts
+++ b/src/x.ts
@@ -1 +1 @@
-this line is not in the file
+replacement
",
    );

    let out = probe(
        &root,
        &[
            "--patch",
            patch.to_str().unwrap(),
            "--",
            "sh",
            "-c",
            "echo the-command-ran",
        ],
    );
    assert!(!out.status.success());
    assert!(!String::from_utf8_lossy(&out.stdout).contains("the-command-ran"));
    assert!(!String::from_utf8_lossy(&out.stdout).contains("TUG-FILE-RECEIPT"));
    assert_eq!(std::fs::read(&target).unwrap(), before);
}

/// The regression that motivated unioning `git apply --numstat` with the header
/// parse. A patch mixing a hunked file with a 100%-similarity rename passes the
/// "names no files" guard on the strength of the hunked file alone, so a
/// header-only scan snapshots one file, `git apply` performs the rename anyway,
/// and the rename is never undone — the probe reporting success on a tree it
/// permanently modified.
#[test]
fn a_rename_riding_along_with_a_hunked_file_is_still_restored() {
    let (_dir, root) = init_repo();
    std::fs::write(root.join("src/keep.ts"), "keep\n").unwrap();
    git(&root, &["add", "-A"]);
    git(&root, &["commit", "-q", "-m", "keep"]);

    // Build the patch the way git really emits one: a content change plus a
    // pure rename, which carries no hunks.
    std::fs::write(root.join("src/x.ts"), "const a = 2;\n").unwrap();
    git(&root, &["mv", "src/keep.ts", "src/moved.ts"]);
    git(&root, &["add", "-A"]);
    let out = tugcore::test_fixtures::git::command()
        .arg("-C")
        .arg(&root)
        .args(["diff", "--cached"])
        .output()
        .unwrap();
    let patch = write_patch(&root, &String::from_utf8_lossy(&out.stdout));
    git(&root, &["reset", "-q", "--hard"]);

    assert!(root.join("src/keep.ts").exists());
    assert!(!root.join("src/moved.ts").exists());

    let out = probe(
        &root,
        &[
            "--patch",
            patch.to_str().unwrap(),
            "--",
            "test",
            "-f",
            "src/moved.ts",
        ],
    );
    // The command saw the renamed file…
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    // …and the rename was undone on the way out.
    assert!(
        root.join("src/keep.ts").exists(),
        "the rename source was not restored"
    );
    assert!(
        !root.join("src/moved.ts").exists(),
        "the rename destination was left behind"
    );
    assert_eq!(
        std::fs::read_to_string(root.join("src/x.ts")).unwrap(),
        "const a = 1;\n"
    );
}

/// A mode-only entry carries neither hunks nor `rename from` — only
/// `old mode`/`new mode`. `git apply --numstat` is the only thing that sees it.
#[test]
fn a_mode_only_change_is_restored() {
    use std::os::unix::fs::PermissionsExt;

    let (_dir, root) = init_repo();
    let target = root.join("src/x.ts");
    let before = std::fs::metadata(&target).unwrap().permissions().mode();

    let mut perms = std::fs::metadata(&target).unwrap().permissions();
    perms.set_mode(before | 0o111);
    std::fs::set_permissions(&target, perms).unwrap();
    git(&root, &["add", "-A"]);
    let out = tugcore::test_fixtures::git::command()
        .arg("-C")
        .arg(&root)
        .args(["diff", "--cached"])
        .output()
        .unwrap();
    let patch = write_patch(&root, &String::from_utf8_lossy(&out.stdout));
    git(&root, &["reset", "-q", "--hard"]);
    std::fs::set_permissions(&target, std::fs::Permissions::from_mode(before)).unwrap();

    let out = probe(&root, &["--patch", patch.to_str().unwrap(), "--", "true"]);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert_eq!(
        std::fs::metadata(&target).unwrap().permissions().mode(),
        before,
        "the mode change was left behind"
    );
}

/// From a subdirectory git still reads its own patches from the repository's
/// root. The probe read them from the current directory, so it protected files
/// that do not exist and left the edit applied and the deleted file deleted.
#[test]
fn a_git_patch_probed_from_a_subdirectory_is_put_back() {
    let (_dir, root) = init_repo();
    let edited = root.join("src/x.ts");
    let deleted = root.join("src/gone.ts");
    std::fs::write(&deleted, "old\n").unwrap();
    git(&root, &["add", "-A"]);
    git(&root, &["commit", "-q", "-m", "a file to delete"]);
    let patch = write_patch(
        &root,
        "\
diff --git a/src/x.ts b/src/x.ts
--- a/src/x.ts
+++ b/src/x.ts
@@ -1 +1 @@
-const a = 1;
+const a = 2;
diff --git a/src/gone.ts b/src/gone.ts
deleted file mode 100644
--- a/src/gone.ts
+++ /dev/null
@@ -1 +0,0 @@
-old
",
    );

    let out = probe(
        &root.join("src"),
        &["--patch", patch.to_str().unwrap(), "--", "cat", "x.ts"],
    );
    let stdout = String::from_utf8_lossy(&out.stdout);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(stdout.starts_with("const a = 2;\n"), "got {stdout}");
    assert_eq!(std::fs::read_to_string(&edited).unwrap(), "const a = 1;\n");
    assert_eq!(std::fs::read_to_string(&deleted).unwrap(), "old\n");
    assert!(stdout.contains("\"restored\""), "got {stdout}");
}

/// A plain patch, with no `diff --git` line, is the other half: git reads its
/// names from the current directory.
#[test]
fn a_plain_patch_probed_from_a_subdirectory_is_put_back() {
    let (_dir, root) = init_repo();
    let patch = write_patch(
        &root,
        "--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-const a = 1;\n+const a = 2;\n",
    );

    let out = probe(
        &root.join("src"),
        &["--patch", patch.to_str().unwrap(), "--", "cat", "x.ts"],
    );
    let stdout = String::from_utf8_lossy(&out.stdout);
    assert!(stdout.starts_with("const a = 2;\n"), "got {stdout}");
    assert_eq!(
        std::fs::read_to_string(root.join("src/x.ts")).unwrap(),
        "const a = 1;\n"
    );
}

#[test]
fn an_extra_path_is_protected_even_when_the_command_writes_it() {
    let (_dir, root) = init_repo();
    let other = root.join("src/other.ts");
    std::fs::write(&other, "untouched\n").unwrap();
    let patch = write_patch(&root, EDIT_PATCH);

    let out = probe(
        &root,
        &[
            "--patch",
            patch.to_str().unwrap(),
            "--path",
            "src/other.ts",
            "--",
            "sh",
            "-c",
            "echo clobbered > src/other.ts",
        ],
    );
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert_eq!(std::fs::read_to_string(&other).unwrap(), "untouched\n");
}
