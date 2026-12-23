//! The `tugtool file gate` decision as the PreToolUse hook actually gets it:
//! by running the binary and reading its JSON.
//!
//! The grammar's own judgments are unit-tested where the grammar lives, and the
//! gate's mapping from refusal to steering text is tested inline in
//! `commands/file.rs`. What only a process can show is the whole path — a
//! command in, one line of JSON out, exit 0 whatever happens — which is what
//! the hook depends on and what a broken gate would take down silently.

mod common;
use common::{tugtool, tugtool_bin};

use std::path::Path;
use std::process::{Command, Output, Stdio};
use tugcore::test_fixtures::git::GitFixture;

/// The gate resolves a path against a checkout, so the test needs a real one.
/// `git init` rather than a hand-written `.git` because this is the process
/// tier: the thing under test is what happens on a real tree.
fn checkout() -> tempfile::TempDir {
    let dir = tempfile::tempdir().expect("temp");
    GitFixture::init(dir.path());
    dir
}

fn gate(root: &Path, command: &str) -> Output {
    tugtool()
        .args(["file", "gate", "--command", command, "--base-dir"])
        .arg(root)
        .output()
        .expect("run tugtool file gate")
}

fn decision(out: &Output) -> serde_json::Value {
    assert_eq!(
        out.status.code(),
        Some(0),
        "the gate must always exit 0 — a crashed gate has to fail open"
    );
    let stdout = String::from_utf8_lossy(&out.stdout);
    serde_json::from_str(stdout.trim()).unwrap_or_else(|e| panic!("not JSON: {stdout} ({e})"))
}

#[test]
fn an_interpreter_writing_a_repo_file_is_denied_and_steered_at_the_rev() {
    let dir = checkout();
    let out = gate(
        dir.path(),
        "python3 - <<'PY'\nimport pathlib\npathlib.Path('src/main.tsx').write_text('x')\nPY",
    );
    let decision = decision(&out);
    assert_eq!(decision["decision"], "deny");
    let reason = decision["reason"].as_str().expect("a reason");
    assert!(reason.contains("tugtool file edit"), "{reason}");
    assert!(reason.contains("src/main.tsx"), "{reason}");
    assert!(
        reason.contains('\n'),
        "the steer shows the shape, which needs its own lines: {reason}"
    );
}

#[test]
fn a_read_only_heredoc_and_a_script_file_are_allowed() {
    let dir = checkout();
    for command in [
        "python3 - <<'PY'\nprint(open('src/main.tsx').read())\nPY",
        "python3 tools/analyze.py src/main.tsx",
        "python3 - <<'PY'\nopen('/tmp/scratch.json','w').write('x')\nPY",
    ] {
        let decision = decision(&gate(dir.path(), command));
        assert_eq!(decision["decision"], "allow", "for `{command}`");
        assert!(decision.get("reason").is_none(), "for `{command}`");
    }
}

#[test]
fn the_older_refusals_still_reach_their_own_verbs() {
    let dir = checkout();
    let lifecycle = decision(&gate(dir.path(), "rm -rf apptest-*"));
    assert_eq!(lifecycle["decision"], "deny");
    assert!(
        lifecycle["reason"]
            .as_str()
            .expect("a reason")
            .contains("rm|mv|cp")
    );

    let edit = decision(&gate(dir.path(), "sed -i '' 's/a/b/' src/*.ts"));
    assert_eq!(edit["decision"], "deny");
    assert!(
        edit["reason"]
            .as_str()
            .expect("a reason")
            .contains("tugtool file edit")
    );

    assert_eq!(decision(&gate(dir.path(), "rm a.ts"))["decision"], "allow");
}

#[test]
fn an_edit_program_is_never_gated_against_itself() {
    let dir = checkout();
    let out = gate(
        dir.path(),
        "tugtool file edit <<'EDIT'\nfile src/main.tsx\n  delete 166\nEDIT",
    );
    assert_eq!(decision(&out)["decision"], "allow");
}

/// Run `tugtool hook <verb>` with `payload` on stdin, and return its stdout.
fn hook(verb: &str, payload: &serde_json::Value, limits: Option<&Path>) -> String {
    use std::io::Write;
    let mut command = tugtool();
    command.args(["hook", verb]).env_remove("TUG_ARC");
    match limits {
        Some(path) => command.env("TUG_CODEX_TURN_LIMITS", path),
        None => command.env_remove("TUG_CODEX_TURN_LIMITS"),
    };
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("run tugtool hook");
    let mut stdin = child.stdin.take().expect("stdin");
    stdin
        .write_all(payload.to_string().as_bytes())
        .expect("write the payload");
    drop(stdin);
    let out = child.wait_with_output().expect("the hook ends");
    assert!(out.status.success());
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

/// The two halves of a skill's limits meet in a file: tugcode writes it
/// (`tugcode/src/codex/access.ts`) and names it in Codex's environment, and
/// the hook Codex runs refuses by it.
#[test]
fn a_codex_patch_is_refused_by_the_limits_on_file_and_only_while_they_are() {
    let dir = checkout();
    let limits = dir.path().join("limits.json");
    let patch = serde_json::json!({
        "tool_name": "apply_patch",
        "tool_input": { "command": "*** Begin Patch\n*** Update File: a.txt\n@@\n-a\n+b\n*** End Patch" },
        "cwd": dir.path(),
    });
    assert_eq!(hook("pre-tool-use", &patch, Some(&limits)), "");
    std::fs::write(
        &limits,
        "{\"skill\":\"tugplug:brief\",\"mustNot\":[\"start-subagent\",\"edit\"]}\n",
    )
    .expect("write the limits");
    let refused = hook("pre-tool-use", &patch, Some(&limits));
    assert!(
        refused.contains("\"permissionDecision\":\"deny\"") && refused.contains("tugplug:brief"),
        "{refused}"
    );
    assert_eq!(hook("pre-tool-use", &patch, None), "");
}

#[test]
fn the_approval_verb_says_allow_or_nothing() {
    let dir = checkout();
    let ask = |command: &str| {
        let asked = serde_json::json!({ "command": command, "cwd": dir.path() });
        hook("approves", &asked, None)
    };
    assert_eq!(ask("tugtool arc status"), "allow");
    assert_eq!(ask("mkdir made"), "");
    assert_eq!(hook("approves", &serde_json::json!("nonsense"), None), "");
}

/// A Codex session at its door: it hears one call and answers `answer`. What
/// it heard comes back from the thread.
fn session_answering(
    door: &Path,
    answer: &'static str,
) -> std::thread::JoinHandle<serde_json::Value> {
    use std::io::{BufRead, BufReader, Write};
    let listener = std::os::unix::net::UnixListener::bind(door).expect("open the door");
    std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().expect("a hook");
        let mut line = String::new();
        BufReader::new(stream.try_clone().expect("clone"))
            .read_line(&mut line)
            .expect("the call");
        stream.write_all(answer.as_bytes()).expect("answer");
        serde_json::from_str(&line).expect("one line of JSON")
    })
}

/// Run the PreToolUse hook with a Codex session's door in its environment.
fn hook_at(door: &Path, payload: &serde_json::Value) -> String {
    use std::io::Write;
    let mut child = tugtool()
        .args(["hook", "pre-tool-use"])
        .env_remove("TUG_ARC")
        .env_remove("TUG_CODEX_TURN_LIMITS")
        .env("TUG_CODEX_HOOK_DOOR", door)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("run tugtool hook");
    let mut stdin = child.stdin.take().expect("stdin");
    stdin
        .write_all(payload.to_string().as_bytes())
        .expect("write the payload");
    drop(stdin);
    let out = child.wait_with_output().expect("the hook ends");
    assert!(out.status.success());
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

/// The other half is `tugcode/src/codex/hook-door.ts`: the hook tells the
/// session of the call as Codex sent it, and refuses it when told to.
#[test]
fn a_codex_session_is_asked_about_a_call_and_its_refusal_is_the_hooks() {
    let dir = checkout();
    let call = |command: &str| {
        serde_json::json!({
            "session_id": "a-thread",
            "tool_use_id": "call_1",
            "tool_name": "Bash",
            "tool_input": { "command": command },
            "cwd": dir.path(),
        })
    };
    let door = dir.path().join("door");
    let push = call("git push --force");

    let session = session_answering(&door, "{\"deny\":\"It rewrites \\\"main\\\".\"}\n");
    let refused: serde_json::Value = serde_json::from_str(&hook_at(&door, &push)).expect("JSON");
    assert_eq!(refused["hookSpecificOutput"]["permissionDecision"], "deny");
    assert_eq!(
        refused["hookSpecificOutput"]["permissionDecisionReason"],
        "It rewrites \"main\"."
    );
    assert_eq!(
        session.join().expect("the session"),
        serde_json::json!({ "payload": push, "approved": false })
    );

    // A session with nothing to say leaves the call to Codex's own question.
    for answer in ["{}\n", "", "not JSON\n"] {
        std::fs::remove_file(&door).expect("shut the door");
        let session = session_answering(&door, answer);
        assert_eq!(hook_at(&door, &push), "", "{answer:?}");
        session.join().expect("the session");
    }

    // One that is gone does too.
    assert_eq!(hook_at(&door, &push), "");
    std::fs::remove_file(&door).expect("shut the door");
    assert_eq!(hook_at(&door, &push), "");

    // A command tugtool approves is still reported, as one to leave alone.
    let session = session_answering(&door, "{}\n");
    hook_at(&door, &call("tugtool arc status"));
    assert_eq!(session.join().expect("the session")["approved"], true);
}

#[test]
fn the_hooks_own_refusal_comes_before_a_codex_sessions() {
    let dir = checkout();
    let door = dir.path().join("door");
    let listener = std::os::unix::net::UnixListener::bind(&door).expect("open the door");
    listener.set_nonblocking(true).expect("nonblocking");
    let refused = hook_at(
        &door,
        &serde_json::json!({
            "tool_name": "Bash",
            "tool_input": { "command": "sed -i '' 's/a/b/' src/*.ts" },
            "cwd": dir.path(),
        }),
    );
    assert!(refused.contains("tugtool file edit"), "{refused}");
    assert!(listener.accept().is_err(), "nobody was asked");
}

/// The hook is the only consumer of the gate's JSON, and the steer's whole
/// value is the shape it shows — a reason flattened on the way through would
/// leave the model a paragraph instead of an example. So the test drives the
/// real script.
///
/// It runs the repo's copy. The one the app actually executes lives in the
/// bundle (`Contents/Resources/tugplug/hooks/`), which is a deployment fact no
/// test can stand in for.
#[test]
fn the_hook_renders_the_steer_with_its_example_intact() {
    let dir = checkout();
    let hook = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../tugplug/engines/claude/hooks/pre-tool-use.sh")
        .canonicalize()
        .expect("the hook is in the tree");
    let tools = Path::new(tugtool_bin())
        .parent()
        .expect("a bin dir")
        .to_path_buf();
    let path = format!(
        "{}:{}",
        tools.display(),
        std::env::var("PATH").unwrap_or_default()
    );

    let payload = serde_json::json!({
        "tool_name": "Bash",
        "tool_input": {
            "command": "python3 - <<'PY'\nimport pathlib\npathlib.Path('src/main.tsx').write_text('x')\nPY"
        }
    })
    .to_string();

    // A cleared environment with a temp `HOME`: the hook sees the PATH it is
    // given and nothing of the developer's.
    let home = tempfile::tempdir().expect("temp");
    let mut child = Command::new("bash")
        .arg(&hook)
        .current_dir(dir.path())
        .env_clear()
        .env("PATH", path)
        .env("HOME", home.path())
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .spawn()
        .expect("run the hook");
    use std::io::Write;
    child
        .stdin
        .as_mut()
        .expect("stdin")
        .write_all(payload.as_bytes())
        .expect("write payload");
    let out = child.wait_with_output().expect("wait");

    let stdout = String::from_utf8_lossy(&out.stdout);
    let decision: serde_json::Value =
        serde_json::from_str(stdout.trim()).unwrap_or_else(|e| panic!("not JSON: {stdout} ({e})"));
    let hook_output = &decision["hookSpecificOutput"];
    assert_eq!(hook_output["permissionDecision"], "deny");
    let reason = hook_output["permissionDecisionReason"]
        .as_str()
        .expect("a reason");
    assert!(reason.contains("tugtool file edit <<'EDIT'"), "{reason}");
    // The example names the file the refused command would have written.
    assert!(reason.contains("\n  file src/main.tsx\n"), "{reason}");
    assert!(reason.contains("--preview"), "{reason}");
}
