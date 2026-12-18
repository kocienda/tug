//! Event-driven git reactions — no polling, no extra OS watch.
//!
//! This does NOT open its own filesystem watcher. It rides the workspace's one
//! and only `FileWatcher` (FSEvents on macOS / inotify on Linux), whose event
//! batches flow unfiltered — including `.git` writes. Consuming that single
//! stream, a debounced batch drives two things:
//!
//!  - the account-global CHANGESET_ALL recompute (`bump`): any change under a
//!    root in a git working tree can alter `git status`, so every batch there
//!    pings the process-global recompute signal — this is what replaced the
//!    aggregate feed's periodic poll. A root in no working tree has no status
//!    to alter: its section is the "Initialize git" offer, which only a
//!    `.git` write changes, so only a `.git`-touching batch bumps there. A
//!    workspace opened on the home directory otherwise recomposed every
//!    project on each Spotlight, mail or browser write under `~/Library`.
//!  - the GIT_HEAD signal (`gh_tx`): only when a batch touched the `.git` dir
//!    (a commit / checkout / reset / merge / rebase, from ANY source) do we
//!    re-read HEAD; if it actually moved, a `GitHeadSignal` is broadcast so a
//!    git-log consumer scoped to this `workspace_key` re-requests its log.
//!
//! One watcher per unique workspace (the registry dedups workspaces by
//! canonical path and refcounts them across cards), and this task is a plain
//! subscriber to it — so ten cards on one directory still cost exactly one OS
//! file-watch.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use tokio::sync::broadcast;
use tokio_util::sync::CancellationToken;
use tracing::{debug, warn};

use tugcast_core::types::{FsEvent, GitHeadSignal};
use tugcast_core::{FeedId, Frame};

use super::git::run_git_line;

/// True when any event in the batch touched the repo's `.git` dir — the cheap
/// gate that keeps `git rev-parse HEAD` off the hot path of plain working-tree
/// saves. Paths are relative to the workspace root (see `FileWatcher`).
fn batch_touches_git(batch: &[FsEvent]) -> bool {
    let is_git = |p: &str| p == ".git" || p.starts_with(".git/");
    batch.iter().any(|ev| match ev {
        FsEvent::Created { path } | FsEvent::Modified { path } | FsEvent::Removed { path } => {
            is_git(path)
        }
        FsEvent::Renamed { from, to } => is_git(from) || is_git(to),
    })
}

/// The path an event names, for the bump reading; a rename names its target.
fn event_path(ev: &FsEvent) -> String {
    match ev {
        FsEvent::Created { path } | FsEvent::Modified { path } | FsEvent::Removed { path } => {
            path.clone()
        }
        FsEvent::Renamed { to, .. } => to.clone(),
    }
}

/// Whether git ignores every path in `batch`, so nothing in it can alter
/// what the aggregate shows.
///
/// Asked of git itself (`check-ignore`), so the answer is git's: nested
/// `.gitignore` files, `info/exclude` and the global excludes all count, and
/// a tracked file is never reported ignored, since a write to one shows in
/// status wherever it lives. An empty batch, a failed check, or any path git
/// does not ignore reads `false`, which bumps as before.
///
/// `.tug/` is ignored by the checkout and read by the aggregate all the
/// same: an arc's documents (`.tug/arcs/<name>/`) carry its stages, and its
/// worktree (`.tug/worktrees/<name>/`) carries the dirty state its row
/// shows. So a path under `.tug/` is never quiet on the checkout's word. One
/// inside an arc's worktree is asked of that worktree instead, where a
/// build's output is ignored and a source file is not; any other bumps.
async fn all_ignored(repo_dir: &Path, batch: &[FsEvent]) -> bool {
    use std::collections::{BTreeMap, BTreeSet};
    let paths: BTreeSet<&str> = batch
        .iter()
        .flat_map(|ev| match ev {
            FsEvent::Created { path } | FsEvent::Modified { path } | FsEvent::Removed { path } => {
                vec![path.as_str()]
            }
            FsEvent::Renamed { from, to } => vec![from.as_str(), to.as_str()],
        })
        .collect();
    if paths.is_empty() {
        return false;
    }
    // Each directory to ask, with the paths to ask it about.
    let mut asks: BTreeMap<PathBuf, BTreeSet<&str>> = BTreeMap::new();
    for path in paths {
        if path != ".tug" && !path.starts_with(".tug/") {
            asks.entry(repo_dir.to_path_buf()).or_default().insert(path);
            continue;
        }
        let inside = path
            .strip_prefix(".tug/worktrees/")
            .and_then(|rest| rest.split_once('/'))
            .filter(|(name, rest)| !name.is_empty() && !rest.is_empty());
        let Some((name, rest)) = inside else {
            return false;
        };
        asks.entry(repo_dir.join(".tug/worktrees").join(name))
            .or_default()
            .insert(rest);
    }
    for (dir, paths) in &asks {
        if !check_ignore_all(dir, paths).await {
            return false;
        }
    }
    true
}

/// Whether `git check-ignore`, run in `dir`, reports every one of `paths`
/// ignored. A failed spawn, a failed write or a non-zero exit reads `false`.
async fn check_ignore_all(dir: &Path, paths: &std::collections::BTreeSet<&str>) -> bool {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let mut cmd = tokio::process::Command::from(tugcore::git_command_for_check_ignore());
    cmd.arg("-C")
        .arg(dir)
        .args(["check-ignore", "-z", "--stdin"])
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null());
    let Ok(mut child) = cmd.spawn() else {
        return false;
    };
    let mut input = Vec::new();
    for path in paths {
        input.extend_from_slice(path.as_bytes());
        input.push(0);
    }
    let (Some(mut stdin), Some(mut stdout)) = (child.stdin.take(), child.stdout.take()) else {
        return false;
    };
    // Written and read at once: git answers each path as it reads it, so a
    // batch larger than a pipe's buffer, written whole before anything was
    // read, left both sides blocked on a full pipe and this watch stopped
    // for good.
    let write = async move {
        let wrote = stdin.write_all(&input).await.is_ok();
        drop(stdin);
        wrote
    };
    let mut printed = Vec::new();
    let (wrote, read) = tokio::join!(write, stdout.read_to_end(&mut printed));
    let Ok(status) = child.wait().await else {
        return false;
    };
    // Exit 0 means at least one path is ignored; anything else is none, or
    // an error.
    if !wrote || read.is_err() || !status.success() {
        return false;
    }
    let ignored: std::collections::BTreeSet<&[u8]> = printed
        .split(|b| *b == 0)
        .filter(|p| !p.is_empty())
        .collect();
    paths.iter().all(|p| ignored.contains(p.as_bytes()))
}

/// Read the workspace's current HEAD sha, or `""` when unborn / not a repo.
async fn read_head(repo_dir: &Path) -> String {
    run_git_line(repo_dir, &["rev-parse", "HEAD"])
        .await
        .unwrap_or_default()
}

/// The same read, blocking — the baseline a workspace takes at construction,
/// where the constructor is synchronous by contract (it runs under the
/// registry mutex, alongside the equally blocking initial directory walk).
///
/// The baseline has an ordering obligation the async read cannot meet: it must
/// be taken BEFORE the OS watch arms. Read it after, and a commit that lands
/// in between is seen by the watch but compares equal to the baseline — the
/// move is swallowed and no `GIT_HEAD` ever fires for it, leaving the client's
/// log stale with nothing to correct it.
pub fn read_head_blocking(repo_dir: &Path) -> String {
    let out = tugcore::git_command()
        .arg("-C")
        .arg(repo_dir)
        .args(["rev-parse", "HEAD"])
        .output();
    match out {
        Ok(o) if o.status.success() => String::from_utf8_lossy(&o.stdout).trim().to_string(),
        _ => String::new(),
    }
}

/// How long a working-tree batch waits for the batches behind it before its
/// `check-ignore` runs. The watcher debounces at 100 ms, so a build or a save
/// burst arrives as a run of batches a few hundred milliseconds apart, and
/// each one spawned its own `git check-ignore`; gathered, the run spawns one.
/// The frame it bumps waits this long at most, which is beneath the aggregate's
/// own rest.
const CHECK_IGNORE_WINDOW: std::time::Duration = std::time::Duration::from_millis(250);

/// Fold into `batch` every batch that arrives within `window` of now, and say
/// whether any of them touched `.git` or the receiver lagged — either of which
/// means HEAD must be read again and the burst bumps whatever it holds.
async fn gather_batches(
    fs_rx: &mut broadcast::Receiver<Vec<FsEvent>>,
    batch: &mut Vec<FsEvent>,
    window: std::time::Duration,
) -> bool {
    let deadline = tokio::time::Instant::now() + window;
    let mut check_git = false;
    loop {
        match tokio::time::timeout_at(deadline, fs_rx.recv()).await {
            Ok(Ok(more)) => {
                check_git |= batch_touches_git(&more);
                batch.extend(more);
            }
            Ok(Err(broadcast::error::RecvError::Lagged(_))) => check_git = true,
            Ok(Err(broadcast::error::RecvError::Closed)) | Err(_) => return check_git,
        }
    }
}

/// React to the workspace's `FileWatcher` batches per the module docs. Runs
/// until `cancel` fires or the watcher's broadcast closes. `workspace_key` is
/// stamped into every `GitHeadSignal` so the client correlates the signal to
/// the workspace it is showing.
pub async fn run_git_workspace_watch(
    repo_dir: PathBuf,
    workspace_key: String,
    baseline_head: String,
    bump: Arc<super::changeset_all::ScopedBump>,
    gh_tx: broadcast::Sender<Frame>,
    mut fs_rx: broadcast::Receiver<Vec<FsEvent>>,
    cancel: CancellationToken,
) {
    // Baseline HEAD so only a *move* past the current value emits a signal.
    // Read by the caller before it armed the watch — see
    // [`read_head_blocking`] for why that order is the whole point.
    let mut last_head = baseline_head;
    // Whether the root is in a git working tree. Read again only when a
    // batch touches `.git`, which `git init` and removing `.git` both do.
    let mut in_repo = super::git::is_within_git_worktree(&repo_dir).await;

    loop {
        // `check_git` is set when we must re-read HEAD: a batch that touched
        // `.git`, or a lag (we may have dropped a git op — re-read to be safe).
        let (mut check_git, first_path, mut batch) = tokio::select! {
            _ = cancel.cancelled() => {
                debug!(dir = ?repo_dir, "git watch shutting down");
                break;
            }
            recv = fs_rx.recv() => match recv {
                Ok(batch) => (batch_touches_git(&batch), batch.first().map(event_path), batch),
                Err(broadcast::error::RecvError::Lagged(n)) => {
                    debug!(dir = ?repo_dir, dropped = n, "git watch lagged; re-checking HEAD");
                    (true, None, Vec::new())
                }
                Err(broadcast::error::RecvError::Closed) => break,
            }
        };

        // Any change under a root in a working tree may alter git status →
        // recompute. Outside one, only a `.git` write can change the section.
        // A working-tree batch first waits out the batches behind it, so one
        // `check-ignore` answers a whole burst ([`gather_batches`]).
        if !check_git && in_repo {
            check_git = gather_batches(&mut fs_rx, &mut batch, CHECK_IGNORE_WINDOW).await;
        }
        if check_git {
            in_repo = super::git::is_within_git_worktree(&repo_dir).await;
        }
        // A batch of paths git ignores alone — a build's output, a cache —
        // cannot alter `git status` either.
        let quiet = !check_git && in_repo && all_ignored(&repo_dir, &batch).await;
        if (in_repo || check_git) && !quiet {
            debug!(target: "tugcast::bump", dir = ?repo_dir, first = ?first_path, "git watch batch");
            bump.mark(&repo_dir, &format!("git_watch {}", repo_dir.display()));
        }

        if check_git {
            let head = read_head(&repo_dir).await;
            if head != last_head {
                last_head.clone_from(&head);
                let signal = GitHeadSignal {
                    workspace_key: workspace_key.clone(),
                    head,
                };
                match serde_json::to_vec(&signal) {
                    Ok(json) => {
                        let _ = gh_tx.send(Frame::new(FeedId::GIT_HEAD, json));
                    }
                    Err(e) => {
                        warn!(error = %e, "git watch: failed to serialize GIT_HEAD");
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;
    use tempfile::TempDir;

    use tugcore::test_fixtures::git::{GitFixture, git};

    fn modified(path: &str) -> Vec<FsEvent> {
        vec![FsEvent::Modified {
            path: path.to_owned(),
        }]
    }

    /// A burst of working-tree batches inside the window is gathered into
    /// one, so one `check-ignore` answers it; a batch past the window waits
    /// for the next turn, and a `.git` batch in the burst asks for HEAD.
    #[tokio::test(start_paused = true)]
    async fn a_burst_of_batches_is_gathered_for_one_check() {
        let (tx, mut rx) = broadcast::channel::<Vec<FsEvent>>(16);
        let window = Duration::from_millis(250);
        let sender = tokio::spawn(async move {
            for (at, path) in [(100, "b.rs"), (200, "c.rs"), (400, "late.rs")] {
                tokio::time::sleep_until(tokio::time::Instant::now() + Duration::from_millis(at))
                    .await;
                let _ = tx.send(modified(path));
            }
            tx
        });
        // The sleeps add up: the three land at 100, 300 and 700 ms.
        let mut batch = modified("a.rs");
        assert!(!gather_batches(&mut rx, &mut batch, window).await);
        let paths: Vec<_> = batch
            .iter()
            .map(|e| match e {
                FsEvent::Modified { path } => path.as_str(),
                _ => "",
            })
            .collect();
        assert_eq!(
            paths,
            ["a.rs", "b.rs"],
            "only what landed inside the window"
        );

        let tx = sender.await.unwrap();
        let mut batch = rx.recv().await.unwrap();
        tx.send(modified(".git/index")).unwrap();
        assert!(gather_batches(&mut rx, &mut batch, window).await);
    }

    fn spawn_committed_repo() -> TempDir {
        TempDir::new().unwrap()
    }

    #[test]
    fn batch_touches_git_detects_dot_git_paths() {
        assert!(batch_touches_git(&[FsEvent::Modified {
            path: ".git/logs/HEAD".to_string()
        }]));
        assert!(batch_touches_git(&[FsEvent::Renamed {
            from: ".git/index.lock".to_string(),
            to: ".git/index".to_string(),
        }]));
        assert!(!batch_touches_git(&[FsEvent::Modified {
            path: "src/main.rs".to_string()
        }]));
        // A file literally named `.gitignore` is not the `.git` dir.
        assert!(!batch_touches_git(&[FsEvent::Modified {
            path: ".gitignore".to_string()
        }]));
    }

    /// A `.git`-touching batch that moved HEAD fires GIT_HEAD + bump; a
    /// working-tree-only batch bumps without a signal — all off one fed stream.
    #[tokio::test]
    async fn head_move_signals_working_edit_only_bumps() {
        let temp = spawn_committed_repo();
        let repo = temp.path().to_path_buf();
        GitFixture::init(&repo);
        std::fs::write(repo.join("a.txt"), "one\n").unwrap();
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-m", "first"]);
        let head1 = run_git_line(&repo, &["rev-parse", "HEAD"]).await.unwrap();

        let bump = Arc::new(super::super::changeset_all::ScopedBump::default());
        let (gh_tx, mut gh_rx) = broadcast::channel::<Frame>(16);
        let (fs_tx, fs_rx) = broadcast::channel::<Vec<FsEvent>>(16);
        let cancel = CancellationToken::new();
        let handle = tokio::spawn(run_git_workspace_watch(
            repo.clone(),
            "ws".to_string(),
            head1.clone(),
            Arc::clone(&bump),
            gh_tx,
            fs_rx,
            cancel.clone(),
        ));

        // A working-tree-only batch → bump, no HEAD signal.
        fs_tx
            .send(vec![FsEvent::Modified {
                path: "a.txt".to_string(),
            }])
            .unwrap();
        tokio::time::timeout(Duration::from_secs(2), bump.notified())
            .await
            .expect("bump on a working-tree edit");
        let none = tokio::time::timeout(Duration::from_millis(500), gh_rx.recv()).await;
        assert!(none.is_err(), "a non-.git batch must not signal HEAD");

        // Now actually move HEAD, then feed a `.git`-touching batch.
        std::fs::write(repo.join("b.txt"), "two\n").unwrap();
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-m", "second"]);
        let head2 = run_git_line(&repo, &["rev-parse", "HEAD"]).await.unwrap();
        assert_ne!(head1, head2);

        fs_tx
            .send(vec![FsEvent::Modified {
                path: ".git/logs/HEAD".to_string(),
            }])
            .unwrap();
        let frame = tokio::time::timeout(Duration::from_secs(5), gh_rx.recv())
            .await
            .expect("GIT_HEAD within timeout")
            .expect("broadcast frame");
        assert_eq!(frame.feed_id, FeedId::GIT_HEAD);
        let signal: GitHeadSignal = serde_json::from_slice(&frame.payload).unwrap();
        assert_eq!(signal.workspace_key, "ws");
        assert_eq!(signal.head, head2);

        cancel.cancel();
        let _ = handle.await;
    }

    /// A root in no git working tree recomposes nothing on a plain write —
    /// a home directory's `~/Library` churns all day — and still bumps on the
    /// `.git` write a `git init` makes, so its "Initialize git" offer clears.
    #[tokio::test]
    async fn a_root_outside_any_repo_bumps_only_on_a_git_write() {
        let temp = tempfile::TempDir::new().unwrap();
        let root = temp.path().to_path_buf();
        assert!(!super::super::git::is_within_git_worktree(&root).await);

        let bump = Arc::new(super::super::changeset_all::ScopedBump::default());
        let (gh_tx, _gh_rx) = broadcast::channel::<Frame>(16);
        let (fs_tx, fs_rx) = broadcast::channel::<Vec<FsEvent>>(16);
        let cancel = CancellationToken::new();
        let handle = tokio::spawn(run_git_workspace_watch(
            root.clone(),
            "ws".to_string(),
            String::new(),
            Arc::clone(&bump),
            gh_tx,
            fs_rx,
            cancel.clone(),
        ));

        fs_tx
            .send(vec![FsEvent::Modified {
                path: "Library/Metadata/CoreSpotlight/index".to_string(),
            }])
            .unwrap();
        let quiet = tokio::time::timeout(Duration::from_millis(500), bump.notified()).await;
        assert!(
            quiet.is_err(),
            "a plain write outside any repo must not bump"
        );

        std::fs::create_dir(root.join(".git")).unwrap();
        fs_tx
            .send(vec![FsEvent::Created {
                path: ".git".to_string(),
            }])
            .unwrap();
        tokio::time::timeout(Duration::from_secs(2), bump.notified())
            .await
            .expect("a .git write bumps");

        // Now in a repo, a plain write bumps again.
        fs_tx
            .send(vec![FsEvent::Modified {
                path: "a.txt".to_string(),
            }])
            .unwrap();
        tokio::time::timeout(Duration::from_secs(2), bump.notified())
            .await
            .expect("a working-tree write bumps once the root is a repo");

        cancel.cancel();
        let _ = handle.await;
    }

    /// A batch git ignores whole — a build writing `target/` — recomposes
    /// nothing; one that names a tracked or an unignored path still bumps.
    #[tokio::test]
    async fn a_batch_of_ignored_paths_does_not_bump() {
        let temp = spawn_committed_repo();
        let repo = temp.path().to_path_buf();
        GitFixture::init(&repo);
        std::fs::write(repo.join(".gitignore"), "target/\n").unwrap();
        std::fs::write(repo.join("a.txt"), "one\n").unwrap();
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-m", "first"]);
        let head = run_git_line(&repo, &["rev-parse", "HEAD"]).await.unwrap();

        let ignored = vec![
            FsEvent::Created {
                path: "target/debug/deps/x.o".to_string(),
            },
            FsEvent::Modified {
                path: "target/debug/x".to_string(),
            },
        ];
        assert!(all_ignored(&repo, &ignored).await);
        let mixed = [
            ignored.clone(),
            vec![FsEvent::Modified {
                path: "a.txt".to_string(),
            }],
        ]
        .concat();
        assert!(!all_ignored(&repo, &mixed).await);
        assert!(!all_ignored(&repo, &[]).await);

        // A build's worth of ignored paths, far past a pipe's buffer, is
        // still answered: the check reads git's answers as it writes.
        let many: Vec<FsEvent> = (0..6000)
            .map(|i| FsEvent::Created {
                path: format!("target/debug/deps/some_crate-{i:016x}.rcgu.o"),
            })
            .collect();
        let answered = tokio::time::timeout(Duration::from_secs(20), all_ignored(&repo, &many))
            .await
            .expect("a large batch is answered");
        assert!(answered);

        let bump = Arc::new(super::super::changeset_all::ScopedBump::default());
        let (gh_tx, _gh_rx) = broadcast::channel::<Frame>(16);
        let (fs_tx, fs_rx) = broadcast::channel::<Vec<FsEvent>>(16);
        let cancel = CancellationToken::new();
        let handle = tokio::spawn(run_git_workspace_watch(
            repo.clone(),
            "ws".to_string(),
            head,
            Arc::clone(&bump),
            gh_tx,
            fs_rx,
            cancel.clone(),
        ));
        fs_tx.send(ignored).unwrap();
        let quiet = tokio::time::timeout(Duration::from_millis(500), bump.notified()).await;
        assert!(quiet.is_err(), "a build's ignored output must not bump");
        fs_tx.send(mixed).unwrap();
        tokio::time::timeout(Duration::from_secs(2), bump.notified())
            .await
            .expect("a batch naming a tracked file bumps");

        cancel.cancel();
        let _ = handle.await;
    }

    /// `.tug/` is ignored by the checkout and shown by the aggregate anyway,
    /// so the checkout's ignore rules never quiet it: an arc document bumps,
    /// and a path in an arc's worktree is judged by that worktree's rules.
    #[tokio::test]
    async fn a_write_under_dot_tug_is_judged_by_what_the_aggregate_reads() {
        let temp = spawn_committed_repo();
        let repo = temp.path().to_path_buf();
        GitFixture::init(&repo);
        std::fs::write(repo.join(".gitignore"), "target/\n.tug/\n").unwrap();
        std::fs::write(repo.join("a.txt"), "one\n").unwrap();
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-m", "first"]);
        git(
            &repo,
            &[
                "worktree",
                "add",
                "-q",
                "-b",
                "tugarc/demo",
                ".tug/worktrees/demo",
            ],
        );
        let modified = |path: &str| {
            vec![FsEvent::Modified {
                path: path.to_string(),
            }]
        };

        // The checkout ignores all of these; only the worktree's own build
        // output is quiet.
        assert!(all_ignored(&repo, &modified(".tug/worktrees/demo/target/debug/x")).await);
        assert!(!all_ignored(&repo, &modified(".tug/worktrees/demo/a.txt")).await);
        assert!(!all_ignored(&repo, &modified(".tug/worktrees/demo/new.txt")).await);
        assert!(!all_ignored(&repo, &modified(".tug/worktrees/demo")).await);
        assert!(!all_ignored(&repo, &modified(".tug/arcs/demo/plan.md")).await);
        assert!(!all_ignored(&repo, &modified(".tug")).await);
        // A worktree that is gone cannot answer, which bumps.
        assert!(!all_ignored(&repo, &modified(".tug/worktrees/gone/target/x")).await);
    }

    /// The channel is a broadcast, and a second subscriber may stand on it
    /// beside the base-motion engine. One HEAD move has to reach both — a
    /// `Sender::send` that fanned out to only the first receiver would leave
    /// whichever engine happened to subscribe later
    /// blind, with nothing in either engine's own code to show for it.
    #[tokio::test]
    async fn every_subscriber_on_the_shared_channel_sees_one_head_move() {
        let temp = spawn_committed_repo();
        let repo = temp.path().to_path_buf();
        GitFixture::init(&repo);
        std::fs::write(repo.join("a.txt"), "one\n").unwrap();
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-m", "first"]);
        let head1 = run_git_line(&repo, &["rev-parse", "HEAD"]).await.unwrap();

        let bump = Arc::new(super::super::changeset_all::ScopedBump::default());
        let (gh_tx, mut first_rx) = broadcast::channel::<Frame>(16);
        // The second subscription, taken exactly as `main.rs` takes the
        // base-motion engine's: off the shared sender, before the watch runs.
        let mut second_rx = gh_tx.subscribe();
        let (fs_tx, fs_rx) = broadcast::channel::<Vec<FsEvent>>(16);
        let cancel = CancellationToken::new();
        let handle = tokio::spawn(run_git_workspace_watch(
            repo.clone(),
            "ws".to_string(),
            head1.clone(),
            Arc::clone(&bump),
            gh_tx,
            fs_rx,
            cancel.clone(),
        ));

        std::fs::write(repo.join("b.txt"), "two\n").unwrap();
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-m", "second"]);
        let head2 = run_git_line(&repo, &["rev-parse", "HEAD"]).await.unwrap();

        fs_tx
            .send(vec![FsEvent::Modified {
                path: ".git/logs/HEAD".to_string(),
            }])
            .unwrap();

        for (label, rx) in [("first", &mut first_rx), ("second", &mut second_rx)] {
            let frame = tokio::time::timeout(Duration::from_secs(5), rx.recv())
                .await
                .unwrap_or_else(|_| panic!("{label} subscriber saw no GIT_HEAD"))
                .expect("broadcast frame");
            assert_eq!(frame.feed_id, FeedId::GIT_HEAD);
            let signal: GitHeadSignal = serde_json::from_slice(&frame.payload).unwrap();
            assert_eq!(signal.workspace_key, "ws", "{label}");
            assert_eq!(signal.head, head2, "{label}");
        }

        cancel.cancel();
        let _ = handle.await;
    }
}
