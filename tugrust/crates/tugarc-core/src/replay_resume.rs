//! A replay a session resolves: stopped on a conflict, finished by the tool.
//!
//! [`crate::replay_onto`] is the engine's replay, and on a conflict it touches
//! nothing: base-motion has nobody to hand a half-applied round to. A session
//! running `tugtool arc replay` does. So the verb's own replay, on a conflict,
//! starts the rebase in the arc's worktree and leaves it **stopped** at the
//! round that conflicts, naming the paths to resolve; `--continue` carries it
//! on after the session resolves them, and records the result exactly as an
//! ordinary replay is recorded — the arc log's `replayed` line, the op-log
//! record an undo reads, the ledger's commit cells. `--abort` puts the arc back
//! where it was. No session needs raw `git rebase`, and none is told to use it.
//!
//! **A recalled resolution is named, never trusted silently.** The rebase runs
//! with the shared rerere cache on, because crossing-settle teaches it what two
//! arcs' merge should be. A path whose resolution the cache supplied is staged
//! for the session but listed as `recalled`, at the stop that recalled it and
//! again at the finish, so it reads as something to check rather than
//! something already settled.

use std::path::{Path, PathBuf};
use tugcore::instance::Paths;

use serde::{Deserialize, Serialize};

use crate::error::ArcError;
use crate::ops::{
    arc_base, branch_exists, branch_name, git_stdout, main_repo_root, worktree_path, write_atomic,
};
use crate::replay::{
    BroughtIn, OpenOp, ReplayOutcome, ReplayedRounds, brought_in, log_replay,
    reconcile_ledger_cells, replayed_note,
};

/// What a stopped replay keeps between the verb that stopped it and the one
/// that finishes it, in the worktree's own git directory: it lives exactly as
/// long as the rebase does, and nothing else reads it.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct StoppedReplay {
    /// The op-log record opened before the rebase began.
    seq: u64,
    base_head: String,
    /// The arc's rounds before the replay, oldest first.
    rounds: Vec<String>,
    brought_in: Vec<BroughtInRecord>,
    /// Every path the cache recalled so far, in the order it recalled them.
    recalled: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct BroughtInRecord {
    sha: String,
    subject: String,
}

const STATE_FILE: &str = "tugarc-replay.json";

/// Replay `name` onto its base the way a session does: as
/// [`crate::replay_onto`], except that a conflict leaves the rebase stopped in
/// the worktree ([`ReplayOutcome::Stopped`]) rather than touching nothing. A
/// replay already stopped is reported again, not started twice.
pub fn replay_resolving(
    paths: &Paths,
    repo_root: &Path,
    name: &str,
    phase: &mut dyn FnMut(usize),
) -> Result<ReplayOutcome, ArcError> {
    let repo = main_repo_root(repo_root);
    let worktree = worktree_path(&repo, name);
    if let Some(state) = read_state(&worktree) {
        if rebase_in_progress(&worktree) {
            return stopped_report(&worktree, &state);
        }
        // The rebase ended outside the tool: record it if it landed, and
        // otherwise start the replay afresh rather than report a stop that
        // is no longer there.
        if let Some(outcome) = settle_outside(paths, &repo, &worktree, name, &state)? {
            return Ok(outcome);
        }
    }
    let outcome = crate::replay_watched(paths, &repo, name, phase)?;
    let ReplayOutcome::Conflicted { base_head, .. } = &outcome else {
        return Ok(outcome);
    };
    start(paths, &repo, &worktree, name, base_head)
}

/// Finish a stopped replay after the session resolved its paths. Stops again
/// at the next round that conflicts; a path still unresolved is named and
/// nothing moves.
pub fn replay_continue(
    paths: &Paths,
    repo_root: &Path,
    name: &str,
) -> Result<ReplayOutcome, ArcError> {
    let repo = main_repo_root(repo_root);
    let worktree = worktree_path(&repo, name);
    let Some(mut state) = read_state(&worktree) else {
        return Ok(ReplayOutcome::Deferred {
            reason: "not-stopped".to_string(),
            detail: format!(
                "arc '{name}' has no stopped replay to continue; run `tugtool arc replay {name}`"
            ),
        });
    };
    if !rebase_in_progress(&worktree) {
        // The rebase was finished or abandoned outside the tool; record a
        // finished one, and say an abandoned one moved nothing.
        return Ok(
            settle_outside(paths, &repo, &worktree, name, &state)?.unwrap_or_else(|| {
                ReplayOutcome::Deferred {
                    reason: "abandoned".to_string(),
                    detail: format!(
                        "the stopped replay of '{name}' ended without landing, and the arc stands where it stood; run `tugtool arc replay {name}` to replay it again"
                    ),
                }
            }),
        );
    }
    let unresolved = unresolved_paths(&worktree);
    if !unresolved.is_empty() {
        return stopped_report(&worktree, &state);
    }
    let recalled = rebase(&worktree, &["--continue"])?;
    note_recalled(&worktree, &mut state, recalled)?;
    if rebase_in_progress(&worktree) {
        return stopped_report(&worktree, &state);
    }
    settle(paths, &repo, &worktree, name, &state)
}

/// Put a stopped replay back: the rebase is aborted, the arc stands where it
/// stood, and the op-log record opened for it is removed.
pub fn replay_abort(paths: &Paths, repo_root: &Path, name: &str) -> Result<bool, ArcError> {
    let repo = main_repo_root(repo_root);
    let worktree = worktree_path(&repo, name);
    let Some(state) = read_state(&worktree) else {
        return Ok(false);
    };
    if rebase_in_progress(&worktree) {
        rebase(&worktree, &["--abort"])?;
    }
    OpenOp { seq: state.seq }.abandon(paths, &repo);
    clear_state(&worktree);
    Ok(true)
}

/// Whether `name` has a replay stopped in its worktree.
pub fn replay_stopped(repo_root: &Path, name: &str) -> bool {
    read_state(&worktree_path(&main_repo_root(repo_root), name)).is_some()
}

fn start(
    paths: &Paths,
    repo: &Path,
    worktree: &Path,
    name: &str,
    base_head: &str,
) -> Result<ReplayOutcome, ArcError> {
    let branch = branch_name(name);
    if !branch_exists(repo, &branch) {
        return Err(ArcError::NotFound {
            name: name.to_string(),
        });
    }
    let tip = git_stdout(repo, &["rev-parse", &branch])?;
    let rounds = git_stdout(
        repo,
        &["rev-list", "--reverse", &format!("{base_head}..{tip}")],
    )?
    .lines()
    .filter(|l| !l.trim().is_empty())
    .map(str::to_owned)
    .collect();
    // Before the rebase moves anything, so an undo can always put it back.
    let op = OpenOp::begin(paths, repo, name)?;
    let mut state = StoppedReplay {
        seq: op.seq,
        base_head: base_head.to_string(),
        rounds,
        brought_in: brought_in(repo, &tip, base_head)
            .into_iter()
            .map(|c| BroughtInRecord {
                sha: c.sha,
                subject: c.subject,
            })
            .collect(),
        recalled: Vec::new(),
    };
    write_state(worktree, &state)?;
    let recalled = rebase(worktree, &[base_head])?;
    note_recalled(worktree, &mut state, recalled)?;
    if rebase_in_progress(worktree) {
        return stopped_report(worktree, &state);
    }
    // Every conflict the walk met, the cache settled once the rounds were
    // applied in order: the rebase ran through.
    settle(paths, repo, worktree, name, &state)
}

/// A rebase that is no longer in progress, landed or not. Landed — the arc's
/// head contains the base it was replayed onto — it is recorded as the
/// replay; otherwise the rebase was aborted or failed and moved nothing, so
/// the op-log record opened for it is removed and the state cleared.
fn settle(
    paths: &Paths,
    repo: &Path,
    worktree: &Path,
    name: &str,
    state: &StoppedReplay,
) -> Result<ReplayOutcome, ArcError> {
    Ok(
        settle_outside(paths, repo, worktree, name, state)?.unwrap_or_else(|| {
            ReplayOutcome::Deferred {
                reason: "rebase-failed".to_string(),
                detail: format!(
                    "the replay of '{name}' did not land, and the arc stands where it stood"
                ),
            }
        }),
    )
}

/// Record a stopped replay whose rebase ended, when it landed; when it did
/// not, abandon its op-log record, clear its state, and answer `None`. A
/// replay is written to the arc log only for a head that holds the base it
/// was replayed onto: an aborted rebase leaves the old rounds standing, and
/// recording them as replayed would claim a move that never happened.
fn settle_outside(
    paths: &Paths,
    repo: &Path,
    worktree: &Path,
    name: &str,
    state: &StoppedReplay,
) -> Result<Option<ReplayOutcome>, ArcError> {
    let branch = branch_name(name);
    let landed = crate::ops::git_output(
        repo,
        &["merge-base", "--is-ancestor", &state.base_head, &branch],
    )
    .is_ok_and(|o| o.status.success());
    if landed {
        return finish(paths, repo, worktree, name, state).map(Some);
    }
    OpenOp { seq: state.seq }.abandon(paths, repo);
    clear_state(worktree);
    Ok(None)
}

fn finish(
    paths: &Paths,
    repo: &Path,
    worktree: &Path,
    name: &str,
    state: &StoppedReplay,
) -> Result<ReplayOutcome, ArcError> {
    let branch = branch_name(name);
    let base_branch = arc_base(repo, name)?;
    let head = git_stdout(repo, &["rev-parse", &branch])?;
    let rebuilt: Vec<String> = git_stdout(
        repo,
        &[
            "rev-list",
            "--reverse",
            &format!("{}..{head}", state.base_head),
        ],
    )?
    .lines()
    .filter(|l| !l.trim().is_empty())
    .map(str::to_owned)
    .collect();
    // A rebase keeps the rounds' order, so equal counts pair one to one. A
    // round that became empty and was dropped breaks the pairing, and the
    // ledger then falls back to matching by subject, as for a rebase by hand.
    let mapping: Vec<(String, String)> = if rebuilt.len() == state.rounds.len() {
        state.rounds.iter().cloned().zip(rebuilt).collect()
    } else {
        Vec::new()
    };
    let replayed = ReplayedRounds {
        head,
        mapping,
        recalled: state.recalled.clone(),
    };
    log_replay(
        paths,
        repo,
        name,
        &replayed_note(repo, &state.base_head, &replayed),
    )?;
    let exact = (!replayed.mapping.is_empty()).then_some(replayed.mapping.as_slice());
    reconcile_ledger_cells(repo, name, &branch, &base_branch, exact)?;
    OpenOp { seq: state.seq }.complete(paths, repo, &branch, replayed.mapping.clone());
    clear_state(worktree);
    Ok(ReplayOutcome::Replayed {
        base_head: state.base_head.clone(),
        mapping: replayed.mapping,
        brought_in: state
            .brought_in
            .iter()
            .map(|c| BroughtIn {
                sha: c.sha.clone(),
                subject: c.subject.clone(),
            })
            .collect(),
        recalled: replayed.recalled,
    })
}

/// The stop as the session reads it: the round being applied, the paths it
/// still has to resolve, and every path the cache recalled so far.
fn stopped_report(worktree: &Path, state: &StoppedReplay) -> Result<ReplayOutcome, ArcError> {
    let round = git_stdout(worktree, &["rev-parse", "REBASE_HEAD"]).unwrap_or_default();
    let round_subject = if round.is_empty() {
        String::new()
    } else {
        git_stdout(worktree, &["log", "-1", "--format=%s", &round]).unwrap_or_default()
    };
    Ok(ReplayOutcome::Stopped {
        base_head: state.base_head.clone(),
        round,
        round_subject,
        paths: unresolved_paths(worktree),
        recalled: state.recalled.clone(),
    })
}

/// Run one `git rebase` step with the shared cache on and no editor, and
/// return the paths the cache settled in it. A non-zero exit is how git says
/// it stopped on a conflict, so it is not an error here: whether the rebase is
/// still in progress is what answers.
///
/// The recalled paths are read from git's own report of each one (`Resolved
/// '<path>' using previous resolution.`, or `Staged …` when it also staged
/// it), with the locale pinned so the words are git's own. `rerere status`
/// cannot say: a path the cache settled is no longer one it tracks.
fn rebase(worktree: &Path, args: &[&str]) -> Result<Vec<String>, ArcError> {
    let mut full = vec![
        "-c",
        "rerere.enabled=true",
        "-c",
        "rerere.autoUpdate=true",
        "rebase",
    ];
    full.extend_from_slice(args);
    let out = tugcore::git_command()
        .arg("-C")
        .arg(worktree)
        .args(&full)
        .env("GIT_EDITOR", "true")
        .env("LC_ALL", "C")
        .output()
        .map_err(|e| ArcError::git("failed to run git rebase", &full, e.to_string()))?;
    let text = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    Ok(recalled_in(&text))
}

/// The paths git reports settling from the cache, in the order it reports
/// them, once each.
fn recalled_in(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        let rest = line
            .strip_prefix("Resolved '")
            .or_else(|| line.strip_prefix("Staged '"));
        let Some(path) = rest.and_then(|r| r.strip_suffix("' using previous resolution.")) else {
            continue;
        };
        if !out.iter().any(|p| p == path) {
            out.push(path.to_string());
        }
    }
    out
}

/// Add the paths the cache settled in this step to the record, which the
/// stop and the finish both report from.
fn note_recalled(
    worktree: &Path,
    state: &mut StoppedReplay,
    recalled: Vec<String>,
) -> Result<(), ArcError> {
    for path in recalled {
        if !state.recalled.contains(&path) {
            state.recalled.push(path);
        }
    }
    if rebase_in_progress(worktree) {
        write_state(worktree, state)?;
    }
    Ok(())
}

fn unresolved_paths(worktree: &Path) -> Vec<String> {
    // Through tugchanges-core's `-z` door: these paths are named to the
    // session, so a path with a space or a newline must come back whole.
    tugchanges_core::git::read_paths(worktree, &["diff", "--name-only", "--diff-filter=U"])
        .unwrap_or_default()
}

fn git_dir(worktree: &Path) -> Option<PathBuf> {
    git_stdout(worktree, &["rev-parse", "--absolute-git-dir"])
        .ok()
        .map(PathBuf::from)
}

fn rebase_in_progress(worktree: &Path) -> bool {
    git_dir(worktree)
        .is_some_and(|dir| dir.join("rebase-merge").exists() || dir.join("rebase-apply").exists())
}

fn state_path(worktree: &Path) -> Option<PathBuf> {
    git_dir(worktree).map(|dir| dir.join(STATE_FILE))
}

fn read_state(worktree: &Path) -> Option<StoppedReplay> {
    if !worktree.exists() {
        return None;
    }
    let text = std::fs::read_to_string(state_path(worktree)?).ok()?;
    serde_json::from_str(&text).ok()
}

fn write_state(worktree: &Path, state: &StoppedReplay) -> Result<(), ArcError> {
    let Some(path) = state_path(worktree) else {
        return Err(ArcError::git(
            "the arc worktree has no git directory",
            &["rev-parse", "--absolute-git-dir"],
            String::new(),
        ));
    };
    let text = serde_json::to_string(state).unwrap_or_default();
    write_atomic(&path, &text)
}

fn clear_state(worktree: &Path) {
    if let Some(path) = state_path(worktree) {
        let _ = std::fs::remove_file(path);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ops::git_output;
    use tugcore::test_fixtures::git::{GitFixture, git};

    fn set(dir: &Path, rel: &str, content: &str) {
        std::fs::write(dir.join(rel), content).unwrap();
    }

    /// A repo on `main`, a `tugarc/demo` arc with a real linked worktree, and
    /// the engine's state rooted in the fixture.
    struct Fixture {
        repo: tempfile::TempDir,
        _home: tempfile::TempDir,
        paths: Paths,
    }

    impl Fixture {
        fn new() -> Self {
            let home = tempfile::tempdir().unwrap();
            let paths = Paths::under(home.path());
            let temp = tempfile::tempdir().unwrap();
            let repo = temp.path();
            GitFixture::init(repo);
            set(repo, "f.txt", "A\n");
            set(repo, "g.txt", "A\n");
            git(repo, &["add", "-A"]);
            git(repo, &["commit", "-m", "base"]);
            git(repo, &["branch", "tugarc/demo"]);
            git(repo, &["config", "branch.tugarc/demo.tugbase", "main"]);
            let wt = worktree_path(repo, "demo");
            git(
                repo,
                &["worktree", "add", wt.to_str().unwrap(), "tugarc/demo"],
            );
            Fixture {
                repo: temp,
                _home: home,
                paths,
            }
        }
        fn path(&self) -> &Path {
            self.repo.path()
        }
        fn worktree(&self) -> PathBuf {
            worktree_path(self.path(), "demo")
        }
        fn tip(&self, rev: &str) -> String {
            git_stdout(self.path(), &["rev-parse", rev]).unwrap()
        }
        fn base(&self, rel: &str, content: &str, msg: &str) {
            set(self.path(), rel, content);
            git(self.path(), &["add", rel]);
            git(self.path(), &["commit", "-m", msg]);
        }
        fn round(&self, rel: &str, content: &str, msg: &str) {
            let wt = self.worktree();
            set(&wt, rel, content);
            git(&wt, &["add", "-A"]);
            git(&wt, &["commit", "-m", msg]);
        }
        /// Resolve `rel` in the worktree to `content` and stage it.
        fn resolve(&self, rel: &str, content: &str) {
            let wt = self.worktree();
            set(&wt, rel, content);
            git(&wt, &["add", rel]);
        }
        fn arc_log(&self) -> String {
            let root = main_repo_root(self.path());
            let path = tugtool_core::paths::project_state_dir_at(&self.paths, &root)
                .join(tugtool_core::paths::ARC_LOG);
            std::fs::read_to_string(path).unwrap_or_default()
        }
        fn replay(&self) -> ReplayOutcome {
            replay_resolving(&self.paths, self.path(), "demo", &mut |_| {}).unwrap()
        }
    }

    #[test]
    fn git_s_recalled_lines_are_read_once_each_in_order() {
        let text = "Auto-merging f.txt\nCONFLICT (content): Merge conflict in f.txt\n\
                    Resolved 'f.txt' using previous resolution.\n\
                    Staged 'src/a b.rs' using previous resolution.\n\
                    Resolved 'f.txt' using previous resolution.\n";
        assert_eq!(recalled_in(text), vec!["f.txt", "src/a b.rs"]);
    }

    /// **A conflict stops, the session resolves it, and the continue lands.**
    /// The stop names the path and leaves the rebase in the worktree; asking
    /// again reports the same stop rather than starting a second; the
    /// continue finishes it, and the arc log records it as a replay.
    #[test]
    fn a_conflicted_replay_stops_and_the_continue_lands_it() {
        let f = Fixture::new();
        f.round("f.txt", "arc\n", "arc rewrites f");
        f.base("f.txt", "base\n", "Join the table");

        let ReplayOutcome::Stopped {
            paths,
            recalled,
            round_subject,
            ..
        } = f.replay()
        else {
            panic!("the replay stops on the conflict");
        };
        assert_eq!(paths, vec!["f.txt".to_string()]);
        assert!(recalled.is_empty());
        assert_eq!(round_subject, "arc rewrites f");
        assert!(rebase_in_progress(&f.worktree()));
        assert!(replay_stopped(f.path(), "demo"));
        assert!(
            matches!(f.replay(), ReplayOutcome::Stopped { .. }),
            "a stopped replay is reported again, not started twice"
        );

        // A continue with the path unresolved moves nothing.
        let again = replay_continue(&f.paths, f.path(), "demo").unwrap();
        assert!(matches!(&again, ReplayOutcome::Stopped { paths, .. } if paths == &["f.txt"]));

        f.resolve("f.txt", "base\narc\n");
        let done = replay_continue(&f.paths, f.path(), "demo").unwrap();
        let ReplayOutcome::Replayed {
            mapping,
            brought_in,
            ..
        } = &done
        else {
            panic!("the continue lands the replay, got {done:?}");
        };
        assert_eq!(mapping.len(), 1);
        assert_eq!(brought_in[0].subject, "Join the table");
        assert_eq!(f.tip("tugarc/demo"), mapping[0].1);
        assert!(!rebase_in_progress(&f.worktree()));
        assert!(!replay_stopped(f.path(), "demo"));
        assert!(
            git_output(
                f.path(),
                &["merge-base", "--is-ancestor", "main", "tugarc/demo"]
            )
            .unwrap()
            .status
            .success(),
            "the arc stands on the base"
        );
        assert_eq!(
            std::fs::read_to_string(f.worktree().join("f.txt")).unwrap(),
            "base\narc\n"
        );
        assert!(f.arc_log().contains("replayed"), "{}", f.arc_log());
    }

    /// **The abort puts the arc back.** The rebase is gone, the branch is on
    /// the tip it had, and nothing is left to continue.
    #[test]
    fn an_aborted_replay_leaves_the_arc_where_it_stood() {
        let f = Fixture::new();
        f.round("f.txt", "arc\n", "arc rewrites f");
        let before = f.tip("tugarc/demo");
        f.base("f.txt", "base\n", "Join the table");
        assert!(matches!(f.replay(), ReplayOutcome::Stopped { .. }));

        assert!(replay_abort(&f.paths, f.path(), "demo").unwrap());
        assert_eq!(f.tip("tugarc/demo"), before);
        assert!(!rebase_in_progress(&f.worktree()));
        assert!(!replay_stopped(f.path(), "demo"));
        assert!(!replay_abort(&f.paths, f.path(), "demo").unwrap());
        assert!(matches!(
            replay_continue(&f.paths, f.path(), "demo").unwrap(),
            ReplayOutcome::Deferred { .. }
        ));
    }

    /// **A rebase abandoned outside the tool records nothing.** The stopped
    /// rebase is aborted with git itself; the continue says the replay ended
    /// without landing, writes no `replayed` line and leaves nothing stopped,
    /// and a fresh replay stops on the same conflict again rather than
    /// reporting the old stop.
    #[test]
    fn a_rebase_aborted_by_hand_is_not_recorded_as_a_replay() {
        let f = Fixture::new();
        f.round("f.txt", "arc\n", "arc rewrites f");
        let before = f.tip("tugarc/demo");
        f.base("f.txt", "base\n", "Join the table");
        assert!(matches!(f.replay(), ReplayOutcome::Stopped { .. }));

        git(&f.worktree(), &["rebase", "--abort"]);
        let outcome = replay_continue(&f.paths, f.path(), "demo").unwrap();
        assert!(
            matches!(&outcome, ReplayOutcome::Deferred { reason, .. } if reason == "abandoned"),
            "{outcome:?}"
        );
        assert_eq!(f.tip("tugarc/demo"), before);
        assert!(!replay_stopped(f.path(), "demo"));
        assert!(
            !f.arc_log().contains("replayed"),
            "nothing replayed: {}",
            f.arc_log()
        );

        // Aborted again by hand, a fresh replay starts over.
        assert!(matches!(f.replay(), ReplayOutcome::Stopped { .. }));
        git(&f.worktree(), &["rebase", "--abort"]);
        let ReplayOutcome::Stopped { paths, .. } = f.replay() else {
            panic!("a fresh replay stops on the conflict again");
        };
        assert_eq!(paths, vec!["f.txt".to_string()]);
        assert!(rebase_in_progress(&f.worktree()));
        assert!(!f.arc_log().contains("replayed"), "{}", f.arc_log());
    }

    /// **A recalled resolution is named, at the stop and at the finish.**
    /// The shared cache knows how `f.txt`'s conflict was resolved before, and
    /// stages it; `g.txt` it has never seen. The stop lists `g.txt` to
    /// resolve and `f.txt` as recalled, and the landed replay still names
    /// `f.txt`, so it reads as something to check.
    #[test]
    fn a_recalled_path_is_named_as_recalled() {
        let f = Fixture::new();
        f.round("f.txt", "arc f\n", "arc rewrites f");
        f.round("g.txt", "arc g\n", "arc rewrites g");
        f.base("f.txt", "base f\n", "base rewrites f");
        f.base("g.txt", "base g\n", "base rewrites g");

        // Teach the cache f.txt's resolution and nothing else, through the
        // pick the replay will make.
        let scratch = tempfile::tempdir().unwrap();
        let at = scratch.path().join("wt");
        git(
            f.path(),
            &["worktree", "add", "--detach", at.to_str().unwrap(), "main"],
        );
        let first = git_stdout(f.path(), &["rev-parse", "tugarc/demo~1"]).unwrap();
        let _ = git_output(&at, &["-c", "rerere.enabled=true", "cherry-pick", &first]);
        set(&at, "f.txt", "base f\narc f\n");
        git(&at, &["add", "f.txt"]);
        git(&at, &["-c", "rerere.enabled=true", "rerere"]);
        let _ = git_output(&at, &["cherry-pick", "--abort"]);
        git(
            f.path(),
            &["worktree", "remove", "--force", at.to_str().unwrap()],
        );

        let mut outcome = f.replay();
        // The cache may settle the first round's pick on its own; when it
        // does, the rebase stops there with nothing left to resolve.
        if let ReplayOutcome::Stopped {
            paths, recalled, ..
        } = &outcome
        {
            if paths.is_empty() {
                assert_eq!(recalled, &vec!["f.txt".to_string()]);
                outcome = replay_continue(&f.paths, f.path(), "demo").unwrap();
            }
        }
        let ReplayOutcome::Stopped {
            paths, recalled, ..
        } = &outcome
        else {
            panic!("the replay stops on g.txt, got {outcome:?}");
        };
        assert_eq!(paths, &vec!["g.txt".to_string()]);
        assert_eq!(recalled, &vec!["f.txt".to_string()], "named at the stop");

        f.resolve("g.txt", "base g\narc g\n");
        let done = replay_continue(&f.paths, f.path(), "demo").unwrap();
        let ReplayOutcome::Replayed { recalled, .. } = &done else {
            panic!("the continue lands the replay, got {done:?}");
        };
        assert_eq!(recalled, &vec!["f.txt".to_string()], "named at the finish");
        assert!(
            f.arc_log().contains("recalled f.txt"),
            "the log says what the cache settled: {}",
            f.arc_log()
        );
        assert_eq!(
            std::fs::read_to_string(f.worktree().join("f.txt")).unwrap(),
            "base f\narc f\n"
        );
    }
}
