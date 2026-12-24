//! Git status parsing + `/diff` sourcing.
//!
//! The GIT status feed (0x20) was retired when the Changeset card replaced
//! the git card ([P16]); this module keeps the shared `git status`
//! porcelain-v2 parser (now driven by `feeds/changeset.rs`) and the
//! single-shot `git diff HEAD` sourcing for the `/diff` sheet (GIT_DIFF,
//! 0x21).

pub mod commit_search;

use std::path::Path;

use tokio::process::Command;
use tracing::warn;

use tugcast_core::types::{
    FileStatus, GitCommitFile, GitCommitFilesSnapshot, GitDiffFile, GitDiffFileStatus,
    GitDiffSnapshot, GitLogCommit, GitLogSnapshot, GitStatus,
};
use tugchanges_core::HUNK_DIFF_FLAGS;

// ---------------------------------------------------------------------------
// The `-z` door, from async code [B01]
// ---------------------------------------------------------------------------
//
// Every path tugcast reads from git comes through one of these three. They are
// thin: the reading, the `-z`, and the parsing all live in
// `tugchanges_core::git`, and what is added here is the hop onto the blocking
// pool, because the door is synchronous `std::process` and tugcast is not.
//
// `spawn_blocking` rather than a second async implementation of the door, and
// that is the point of [B01]: a second implementation is a second place for a
// listing to be spelled without `-z`, which is the defect this arc exists to
// remove. tugcast already crosses this bridge for every other
// `tugchanges_core` call it makes.
//
// Each one flattens its error to a `String`. A caller here degrades — an
// empty snapshot, a skipped cycle — rather than propagating, so the typed
// distinction the door draws has no consumer on this side; the caller that
// must not swallow [B06] is the commit boundary, and it is in
// `tugchanges_core` where the type is.

/// Run a bare path listing through the door: `ls-files`, `diff --name-only`,
/// `ls-tree --name-only`, `show --name-only`.
pub(crate) async fn git_paths(dir: &Path, args: &[&str]) -> Result<Vec<String>, String> {
    let dir = dir.to_path_buf();
    let args: Vec<String> = args.iter().map(|s| (*s).to_owned()).collect();
    tokio::task::spawn_blocking(move || {
        let borrowed: Vec<&str> = args.iter().map(String::as_str).collect();
        tugchanges_core::read_paths(&dir, &borrowed).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("git listing task failed: {e}"))?
}

/// Run a listing through the door and hand back its **records**, unclassified.
///
/// For the one shape that is not a bare path listing: `git log -z
/// --name-only`, where a commit's formatted record and the paths that follow
/// it share the stream and the caller tells them apart. The value over reading
/// stdout and splitting on NUL by hand is the same as everywhere else — the
/// door decodes rather than substituting, so an undecodable path is an error
/// instead of a U+FFFD-bearing name that matches no file ([B06]).
pub(crate) async fn git_records(dir: &Path, args: &[&str]) -> Result<Vec<String>, String> {
    let dir = dir.to_path_buf();
    let args: Vec<String> = args.iter().map(|s| (*s).to_owned()).collect();
    tokio::task::spawn_blocking(move || {
        let borrowed: Vec<&str> = args.iter().map(String::as_str).collect();
        tugchanges_core::listing(&dir, &borrowed).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("git listing task failed: {e}"))?
}

/// Read a `--numstat` listing through the door.
///
/// Its entries are what a patch's file names are taken from: read in the same
/// order git emits the patch, they name every chunk without anybody parsing a
/// quoted `+++ b/…` header.
pub(crate) async fn git_numstat(
    dir: &Path,
    args: &[&str],
) -> Result<Vec<tugchanges_core::NumstatEntry>, String> {
    let dir = dir.to_path_buf();
    let args: Vec<String> = args.iter().map(|s| (*s).to_owned()).collect();
    tokio::task::spawn_blocking(move || {
        let borrowed: Vec<&str> = args.iter().map(String::as_str).collect();
        tugchanges_core::read_numstat(&dir, &borrowed).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("git numstat task failed: {e}"))?
}

/// Read `git [pre…] status --porcelain=v2 [extra…]` through the door.
pub(crate) async fn git_status(
    dir: &Path,
    pre: &[&str],
    extra: &[&str],
) -> Result<tugchanges_core::StatusReport, String> {
    let dir = dir.to_path_buf();
    let pre: Vec<String> = pre.iter().map(|s| (*s).to_owned()).collect();
    let extra: Vec<String> = extra.iter().map(|s| (*s).to_owned()).collect();
    tokio::task::spawn_blocking(move || {
        let pre: Vec<&str> = pre.iter().map(String::as_str).collect();
        let extra: Vec<&str> = extra.iter().map(String::as_str).collect();
        tugchanges_core::read_status_from(&dir, &pre, &extra).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("git status task failed: {e}"))?
}

/// Join a `--numstat` read and a `--name-status` read of the same commit into
/// per-file stats, both through the door.
pub(crate) async fn git_file_stats(
    dir: &Path,
    numstat_args: &[&str],
    name_status_args: &[&str],
) -> Result<Vec<tugchanges_core::FileStat>, String> {
    let dir = dir.to_path_buf();
    let numstat: Vec<String> = numstat_args.iter().map(|s| (*s).to_owned()).collect();
    let name_status: Vec<String> = name_status_args.iter().map(|s| (*s).to_owned()).collect();
    tokio::task::spawn_blocking(move || {
        let numstat: Vec<&str> = numstat.iter().map(String::as_str).collect();
        let name_status: Vec<&str> = name_status.iter().map(String::as_str).collect();
        tugchanges_core::read_file_stats(&dir, &numstat, &name_status).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("git file-stats task failed: {e}"))?
}

/// Project a [`StatusReport`](tugchanges_core::StatusReport) into `GitStatus`.
///
/// The reading and the parsing are the door's ([P06]/[P08]); what happens here
/// is only the map into the `tugcast_core` wire type: each tracked entry's XY splits into a staged
/// (X, rendered `R` for a rename) and/or unstaged (Y) `FileStatus`, in the same
/// per-line order as before; untracked paths and branch/ahead/behind/head carry
/// straight over. `head_message` is filled separately via git log. The wire
/// contract is unchanged — only where the report comes from moved.
pub(crate) fn git_status_wire(report: &tugchanges_core::StatusReport) -> GitStatus {
    let mut staged: Vec<FileStatus> = Vec::new();
    let mut unstaged: Vec<FileStatus> = Vec::new();
    for entry in &report.entries {
        let mut chars = entry.xy.chars();
        let x = chars.next().unwrap_or('.');
        let y = chars.next().unwrap_or('.');
        if x != '.' {
            staged.push(FileStatus {
                path: entry.path.clone(),
                status: if entry.renamed {
                    "R".to_string()
                } else {
                    x.to_string()
                },
            });
        }
        if y != '.' {
            unstaged.push(FileStatus {
                path: entry.path.clone(),
                status: y.to_string(),
            });
        }
    }
    GitStatus {
        branch: report.branch.clone(),
        ahead: report.ahead,
        behind: report.behind,
        staged,
        unstaged,
        untracked: report.untracked.clone(),
        head_sha: report.head_sha.clone(),
        head_message: String::new(), // Filled separately via git log
    }
}

/// Fetch the HEAD commit message
pub(crate) async fn fetch_head_message(repo_dir: &Path) -> String {
    let output = Command::from(tugcore::git_command())
        .args([
            "-C",
            &repo_dir.to_string_lossy(),
            "log",
            "-1",
            "--format=%s",
        ])
        .output()
        .await;

    match output {
        Ok(o) if o.status.success() => String::from_utf8_lossy(&o.stdout).trim().to_string(),
        _ => String::new(),
    }
}

/// Fetch git status output
///
/// `--no-optional-locks` keeps this background poll from taking the repo's
/// `index.lock` to refresh the stat cache. The event-driven git watch fires
/// this recompute on every `.git`-touching batch, so an optional lock here
/// races a concurrent user `git commit`/`git add` in the same repo (the commit
/// fails with `index.lock: File exists`). A read-only status has no need to
/// write the index, so we opt out of the lock entirely.
pub(crate) async fn fetch_git_status(repo_dir: &Path) -> Option<tugchanges_core::StatusReport> {
    match git_status(repo_dir, &["--no-optional-locks"], &["--branch"]).await {
        Ok(report) => Some(report),
        Err(e) => {
            // The door hands back git's own trimmed stderr; the tracing fmt
            // layer appends its own newline per event, so an untrimmed one
            // would leave a blank line in the log file.
            warn!(error = %e, "git status command failed");
            None
        }
    }
}

/// Cheap, subprocess-free check for whether `dir` lies within a git working
/// tree: walk up from `dir` looking for a `.git` entry (a directory for a
/// normal repo, a file for a worktree/submodule), stopping at the filesystem
/// root.
///
/// Used to gate the `git status` poll. A non-git project dir (e.g.
/// `/tmp/scratch`) otherwise forks a `git` every cycle that fails with exit
/// 128 and logs a warning — forever. With this gate it costs only a handful
/// of `stat`s per cycle, and the feed self-activates the moment a `.git`
/// appears (a `git init` after the card is already live). The ancestor walk
/// matters because a project dir can be a *subdirectory* of a repo, where
/// `.git` lives above it.
pub(crate) async fn is_within_git_worktree(dir: &Path) -> bool {
    let mut cursor = Some(dir);
    while let Some(current) = cursor {
        if tokio::fs::metadata(current.join(".git")).await.is_ok() {
            return true;
        }
        cursor = current.parent();
    }
    false
}

// ---------------------------------------------------------------------------
// Making a repository
// ---------------------------------------------------------------------------

/// `git init -b main` in `dir`, or git's own words for why not. What may be
/// initialized is the caller's to decide.
pub(crate) async fn init_repository(dir: &Path) -> Result<(), String> {
    let output = tokio::process::Command::from(tugcore::git_command())
        .arg("-C")
        .arg(dir)
        .args(["init", "-b", "main"])
        .output()
        .await
        .map_err(|err| err.to_string())?;
    if output.status.success() {
        return Ok(());
    }
    let detail = String::from_utf8_lossy(&output.stderr).trim().to_string();
    Err(if detail.is_empty() {
        "git init failed".to_string()
    } else {
        detail
    })
}

// ---------------------------------------------------------------------------
// Single-shot `git diff HEAD` sourcing for the `/diff` sheet ([#step-10a])
// ---------------------------------------------------------------------------

/// The ref the working tree is diffed against for `/diff`. Claude Code's
/// `/diff` shows "Uncommitted changes (git diff HEAD)"; we match it.
const GIT_DIFF_BASE: &str = "HEAD";

/// The bytes of diff text one reply may carry, as they are encoded on the wire.
/// Half of what a page accepts in a frame, so the file list and its counts,
/// which are never left out, have the other half.
const DIFF_BODY_BUDGET: usize = tugcast_core::MAX_PAYLOAD_SIZE / 2;

/// The length of `value` once encoded as JSON, without building the encoding.
fn encoded_len<T: serde::Serialize + ?Sized>(value: &T) -> usize {
    struct Count(usize);
    impl std::io::Write for Count {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            self.0 += buf.len();
            Ok(buf.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let mut count = Count(0);
    serde_json::to_writer(&mut count, value).expect("counting cannot fail");
    count.0
}

/// Leave out the diff text of the files that do not fit in `budget`, marking
/// each `too_large`. Every file keeps its row, status, counts and hunk ids.
///
/// The hunk ids are kept whatever happens, so they are charged first. Text is
/// then admitted smallest first, so one large file costs only itself and never
/// the small files beside it.
fn bound_diff_bodies(files: &mut [GitDiffFile], budget: usize) {
    let ids: usize = files.iter().map(|f| encoded_len(&f.hunks)).sum();
    let mut left = budget.saturating_sub(ids);
    let mut by_size: Vec<(usize, &mut GitDiffFile)> = files
        .iter_mut()
        .map(|f| (encoded_len(&f.unified), f))
        .collect();
    by_size.sort_by_key(|(size, _)| *size);
    for (size, file) in by_size {
        if size <= left {
            left -= size;
        } else {
            left = 0;
            file.unified = String::new();
            file.too_large = true;
        }
    }
}

/// The reply for a diff of `files` in a repository. The totals are summed from
/// the files, so the header always equals what the client renders, and the diff
/// text is bounded here for every flavor of diff alike.
fn diff_snapshot(
    request_id: String,
    workspace_key: &str,
    base: String,
    mut files: Vec<GitDiffFile>,
) -> GitDiffSnapshot {
    bound_diff_bodies(&mut files, DIFF_BODY_BUDGET);
    GitDiffSnapshot {
        request_id,
        workspace_key: workspace_key.to_string(),
        base,
        no_repo: false,
        file_count: files.len() as u32,
        total_added: files.iter().map(|f| f.added).sum(),
        total_removed: files.iter().map(|f| f.removed).sum(),
        files,
    }
}

/// Run `git diff HEAD` in `repo_dir` and assemble a single-shot
/// [`GitDiffSnapshot`] for a `/diff` request.
///
/// The diff is computed in the project dir tugcast already keys git by (the
/// dir behind the Z4B GIT-status chip). Rename detection is on (`-M`),
/// colorization off, and `core.quotepath=false` so non-ASCII paths arrive
/// literal. The reply is assembled by [`diff_snapshot`], which bounds it.
///
/// On a git error — most commonly a repository with no commits, where `HEAD`
/// does not resolve — the snapshot is empty (`file_count = 0`); the sheet
/// shows its "no changes" state rather than surfacing a raw git failure.
///
/// A non-empty `paths` narrows the diff with a `-- <paths…>` pathspec
/// (repo-relative), so the changeset card can scope the sheet to one file or
/// one changeset. An empty slice keeps the whole-tree behavior.
pub async fn build_git_diff_snapshot(
    repo_dir: &Path,
    request_id: String,
    workspace_key: &str,
    paths: &[String],
) -> GitDiffSnapshot {
    // Distinguish "not a git repo" from "clean repo" so the client can say so
    // rather than misreport a clean tree. Cheap, subprocess-free.
    if !is_within_git_worktree(repo_dir).await {
        return GitDiffSnapshot {
            request_id,
            workspace_key: workspace_key.to_string(),
            base: GIT_DIFF_BASE.to_string(),
            no_repo: true,
            file_count: 0,
            total_added: 0,
            total_removed: 0,
            files: Vec::new(),
        };
    }
    let files = match fetch_git_diff_with_untracked(repo_dir, paths).await {
        Some((output, listed)) => parse_git_diff(&output, &listed),
        None => Vec::new(),
    };
    diff_snapshot(request_id, workspace_key, GIT_DIFF_BASE.to_string(), files)
}

/// Assemble a single-shot [`GitDiffSnapshot`] for one **commit** — what the
/// `/commit` receipt's file rows expand into ([P08]). The diff is the commit
/// against its first parent via `git diff-tree --no-commit-id --root -M -p`,
/// which also covers a root commit (diffed against the empty tree). A
/// non-empty `paths` narrows with a pathspec so a receipt row can fetch just
/// its own file. A missing sha (rebase, gc) yields an empty snapshot, not an
/// error — the client shows a notice while the frozen rows stay intact.
pub async fn build_commit_diff_snapshot(
    repo_dir: &Path,
    request_id: String,
    workspace_key: &str,
    sha: &str,
    paths: &[String],
) -> GitDiffSnapshot {
    if !is_within_git_worktree(repo_dir).await {
        return GitDiffSnapshot {
            request_id,
            workspace_key: workspace_key.to_string(),
            base: sha.to_string(),
            no_repo: true,
            file_count: 0,
            total_added: 0,
            total_removed: 0,
            files: Vec::new(),
        };
    }
    let mut args: Vec<&str> = vec![
        "-c",
        "core.quotepath=false",
        "diff-tree",
        "--no-commit-id",
        "--root",
        "--no-color",
        "-M",
        "-p",
        sha,
    ];
    if !paths.is_empty() {
        args.push("--");
        args.extend(paths.iter().map(String::as_str));
    }
    // The same diff, listed: `--numstat` for `-p`, every other flag held,
    // so its entries face the patch's chunks one for one.
    let mut listing_args: Vec<&str> = args.clone();
    listing_args[args.iter().position(|a| *a == "-p").expect("-p")] = "--numstat";
    let listed = git_numstat(repo_dir, &listing_args)
        .await
        .unwrap_or_default();
    let files = match run_git_capture(repo_dir, &args).await {
        Some(output) => parse_git_diff(&output, &listed),
        None => Vec::new(),
    };
    diff_snapshot(request_id, workspace_key, sha.to_string(), files)
}

/// One GIT_COMMIT_FILES_QUERY, as the page sends it.
#[derive(Debug, Default, serde::Deserialize)]
pub struct CommitFilesQuery {
    pub root: Option<String>,
    #[serde(default, rename = "requestId")]
    pub request_id: String,
    #[serde(default)]
    pub sha: String,
    /// Whether a commit `root` does not hold may be answered from another
    /// project. Asked for by a reader of prose, which wants to know what a hash
    /// names; not by one opening a commit in a repository it has already named,
    /// where another project's commit would be the wrong answer.
    #[serde(default)]
    pub elsewhere: bool,
    /// The session the hash was written in, whose edited projects are searched
    /// first. Absent on a surface that belongs to no session.
    pub session: Option<String>,
}

/// Where else to look for a commit the query's own project does not hold.
pub struct Elsewhere<'a> {
    pub search: &'a commit_search::CommitSearch,
    pub session: Option<&'a str>,
}

/// Assemble a single-shot [`GitCommitFilesSnapshot`] — the changed files of one
/// commit (name-status joined with numstat counts), what a History row expands
/// into ([P10]). This is the light list, no unified diff text: each file's hunks
/// are fetched lazily per-row through the existing commit-flavor GIT_DIFF path.
///
/// Every commit-shaped token the transcript's annotator finds arrives here as
/// a verdict query, and most of them are not commits: a session id's first
/// eight hex digits look exactly like a short sha. So the whole reading is one
/// `git show` ([`tugchanges_core::read_commit_show`]), which answers "no such
/// commit" by failing quietly, and each answer is kept in a server-side cache
/// keyed by the repository and the sha ([`CommitCache`]), so a transcript
/// scrolled past the same hash again asks git nothing. A missing sha (rebase,
/// gc) yields an empty `full_sha`, not an error; a non-git dir returns
/// `no_repo: true`.
///
/// With `elsewhere`, a commit `repo_dir` does not hold is looked for in the
/// machine's other projects, and the snapshot's `root` names the one that
/// answered. `repo_dir` always answers first.
pub async fn build_commit_files_snapshot(
    repo_dir: &Path,
    request_id: String,
    workspace_key: &str,
    sha: &str,
    elsewhere: Option<Elsewhere<'_>>,
) -> GitCommitFilesSnapshot {
    let no_repo = !is_within_git_worktree(repo_dir).await;
    let mut root = repo_dir.to_path_buf();
    let mut reading = if no_repo {
        None
    } else {
        read_commit_cached(repo_dir, sha).await
    };
    if let (None, Some(Elsewhere { search, session })) = (&reading, elsewhere) {
        if let Some(found) = search.find(repo_dir, session, sha).await {
            reading = read_commit_cached(&found.root, &found.sha).await;
            root = found.root;
        }
    }
    let found = reading.is_some();
    let reading = reading.unwrap_or_default();
    GitCommitFilesSnapshot {
        request_id,
        workspace_key: workspace_key.to_string(),
        sha: sha.to_string(),
        full_sha: reading.full_sha,
        root: if found {
            root.to_string_lossy().into_owned()
        } else {
            String::new()
        },
        no_repo: no_repo && !found,
        subject: reading.subject,
        body: reading.body,
        author: reading.author,
        author_email: reading.author_email,
        date: reading.date,
        author_date: reading.author_date,
        files: reading.files,
    }
}

/// What one commit reads as: its identity and its changed files, the part of a
/// [`GitCommitFilesSnapshot`] that is the same for every request.
#[derive(Clone, Default, Debug, PartialEq)]
struct CommitReading {
    full_sha: String,
    subject: String,
    body: String,
    author: String,
    author_email: String,
    date: String,
    author_date: String,
    files: Vec<GitCommitFile>,
}

/// How long "no such commit" is believed: a hash can come to name a commit
/// (a fetch, a commit made after the token was printed), so a miss is asked
/// again after this. A commit that resolved is an immutable object and is
/// kept until the cache is full.
const COMMIT_MISS_TTL: std::time::Duration = std::time::Duration::from_secs(60);

/// The most answers the cache holds; past it, it starts over.
const COMMIT_CACHE_CAP: usize = 2048;

/// The server-side commit cache: `(repo_dir, lowercased sha)` to a reading,
/// or to the moment a miss was read.
type CommitCache = std::collections::HashMap<
    (std::path::PathBuf, String),
    Result<CommitReading, std::time::Instant>,
>;

static COMMIT_CACHE: std::sync::LazyLock<parking_lot::Mutex<CommitCache>> =
    std::sync::LazyLock::new(Default::default);

/// [`read_commit`], answered from [`COMMIT_CACHE`] when it can be.
async fn read_commit_cached(repo_dir: &Path, sha: &str) -> Option<CommitReading> {
    let key = (repo_dir.to_path_buf(), sha.to_ascii_lowercase());
    match COMMIT_CACHE.lock().get(&key) {
        Some(Ok(reading)) => return Some(reading.clone()),
        Some(Err(at)) if at.elapsed() < COMMIT_MISS_TTL => return None,
        _ => {}
    }
    let read = read_commit(repo_dir, sha).await;
    let mut cache = COMMIT_CACHE.lock();
    if cache.len() >= COMMIT_CACHE_CAP {
        cache.clear();
    }
    cache.insert(key, read.clone().ok_or_else(std::time::Instant::now));
    read
}

/// Read one commit's identity and files in one `git show`; `None` when `sha`
/// names no commit.
///
/// `^{commit}` tells git which kind of object is wanted, so a hash that names a
/// blob or a tree is no commit. The unit separator cannot appear in a name or in
/// `%s` (which strips newlines), so the split is unambiguous; the body (`%b`)
/// goes last, because it is the one field that carries newlines of its own.
async fn read_commit(repo_dir: &Path, sha: &str) -> Option<CommitReading> {
    let dir = repo_dir.to_path_buf();
    let rev = format!("{sha}^{{commit}}");
    let format = format!(
        "%H{LOG_FIELD_SEP}%s{LOG_FIELD_SEP}%an{LOG_FIELD_SEP}%ae{LOG_FIELD_SEP}%ad{LOG_FIELD_SEP}%aI{LOG_FIELD_SEP}%b"
    );
    let read = tokio::task::spawn_blocking(move || {
        tugchanges_core::read_commit_show(&dir, &rev, &format, &["--date=short"])
    })
    .await;
    let (header, stats) = match read {
        Ok(Ok(Some(read))) => read,
        Ok(Ok(None)) => return None,
        Ok(Err(e)) => {
            warn!(error = %e, "git show of a commit could not be read");
            return None;
        }
        Err(e) => {
            warn!(error = %e, "git show task failed");
            return None;
        }
    };
    let mut fields = header.trim_end_matches('\n').split(LOG_FIELD_SEP);
    let mut next = || fields.next().unwrap_or_default().to_string();
    let (full_sha, subject, author, author_email, date, author_date) =
        (next(), next(), next(), next(), next(), next());
    let body = next().trim_end().to_string();
    let files = stats
        .into_iter()
        .map(|f| GitCommitFile {
            path: f.path,
            status: f.status,
            added: f.added.unwrap_or(0),
            removed: f.deleted.unwrap_or(0),
        })
        .collect();
    Some(CommitReading {
        full_sha,
        subject,
        body,
        author,
        author_email,
        date,
        author_date,
        files,
    })
}

// ---------------------------------------------------------------------------
// Recent-commits (`git log`) sourcing for the Git History surface.
// ---------------------------------------------------------------------------

/// The unit-separator byte git emits for `%x1f` — used to delimit the log
/// record fields. It cannot appear in an author name, a single-line subject
/// (`%s` strips newlines), or a body, so the field split is unambiguous.
const LOG_FIELD_SEP: char = '\u{1f}';

/// The record-separator byte (`%x1e`) git joins repeated `Tug-Arc:` trailer
/// values with — chosen so it survives the `-z` NUL record terminator.
const LOG_TRAILER_SEP: char = '\u{1e}';

/// Assemble a single-shot [`GitLogSnapshot`] — one page of `limit` commits in
/// `repo_dir`, starting `offset` commits back from HEAD.
///
/// Gated on [`is_within_git_worktree`] — a non-git dir short-circuits to
/// `no_repo: true` before any git fork. The branch comes from
/// `git branch --show-current` (empty/`None` → `"(detached)"`, which also
/// covers an unborn HEAD spelled empty). A failed `git log` — most commonly an
/// unborn HEAD in a fresh `git init` — yields empty `commits` with
/// `no_repo: false`, mirroring how [`build_git_diff_snapshot`] treats a
/// `HEAD`-less repo as empty, not an error.
///
/// `has_more` is measured, not guessed: the walk asks git for one commit MORE
/// than the page needs and reports whether that probe came back, then drops it.
/// A count (`git rev-list --count`) would walk the whole history to answer a
/// yes/no question; the extra commit costs one more record.
///
/// A `query` that is not empty once trimmed narrows the snapshot to the
/// commits it names, over the whole of HEAD's history rather than the pages a
/// client has loaded. A commit matches when its **subject** contains the query
/// as a fixed string, case-insensitively — and a hex query of four or more
/// characters is also resolved as a commit prefix, whose commit leads the
/// matches when it names exactly one ([`resolve_commit_prefix`]).
///
/// Under a query `offset` and `limit` page the *matches*, and `has_more` is
/// measured the same way: one match more than the page is asked for and
/// dropped. The matches are found first, as bare shas
/// ([`matching_commit_shas`]), and only the page's own commits are then read in
/// full, so a query that matches thousands of commits costs one line each
/// rather than a record with its changed paths.
pub async fn build_git_log_snapshot(
    repo_dir: &Path,
    request_id: String,
    workspace_key: &str,
    offset: u32,
    limit: u32,
    query: &str,
) -> GitLogSnapshot {
    if !is_within_git_worktree(repo_dir).await {
        return GitLogSnapshot {
            request_id,
            workspace_key: workspace_key.to_string(),
            branch: String::new(),
            no_repo: true,
            offset,
            has_more: false,
            commits: Vec::new(),
        };
    }
    let branch = run_git_line(repo_dir, &["branch", "--show-current"])
        .await
        .unwrap_or_else(|| "(detached)".to_string());
    let query = query.trim();
    let mut commits = if query.is_empty() {
        let limit_arg = format!("-n{}", limit.saturating_add(1));
        let skip_arg = format!("--skip={offset}");
        read_git_log(repo_dir, &[&skip_arg, &limit_arg], &[]).await
    } else {
        let shas = matching_commit_shas(repo_dir, query, offset, limit.saturating_add(1)).await;
        if shas.is_empty() {
            Vec::new()
        } else {
            // `--no-walk=unsorted` reads exactly the commits named, in the
            // order named — the order the matches were ranked in — instead of
            // walking back from each.
            let mut selection: Vec<&str> = vec!["--no-walk=unsorted"];
            selection.extend(shas.iter().map(String::as_str));
            read_git_log(repo_dir, &selection, &[]).await
        }
    };
    // The probe commit answered "is there more"; it is not part of this page.
    let has_more = commits.len() > limit as usize;
    commits.truncate(limit as usize);
    GitLogSnapshot {
        request_id,
        workspace_key: workspace_key.to_string(),
        branch,
        no_repo: false,
        offset,
        has_more,
        commits,
    }
}

/// The commits a search `query` names, as full shas in result order: the
/// commit a hex query resolves to as a prefix, then every commit on HEAD's
/// history whose subject contains the query, newest first. `offset` matches
/// are skipped and at most `take` returned.
///
/// Git does the walk and the first cut (`--grep -i -F`), which reads the whole
/// message; the subject is then checked here, because git has no filter that
/// reads the subject line alone and a commit whose body merely mentions the
/// query is not what a typed fragment of a subject is asking for.
async fn matching_commit_shas(repo_dir: &Path, query: &str, offset: u32, take: u32) -> Vec<String> {
    let mut shas: Vec<String> = Vec::new();
    if let Some(sha) = resolve_commit_prefix(repo_dir, query).await {
        shas.push(sha);
    }
    let needle = query.to_lowercase();
    let grep_arg = format!("--grep={query}");
    match git_records(
        repo_dir,
        &["log", "-z", "-i", "-F", &grep_arg, "--format=%H%x1f%s"],
    )
    .await
    {
        Ok(records) => {
            for record in &records {
                let Some((sha, subject)) =
                    record.trim_start_matches('\n').split_once(LOG_FIELD_SEP)
                else {
                    continue;
                };
                // The prefix-resolved commit already leads; a subject match on
                // the same commit is not a second result.
                if subject.to_lowercase().contains(&needle) && shas.first().is_none_or(|s| s != sha)
                {
                    shas.push(sha.to_string());
                }
            }
        }
        Err(e) => warn!(error = %e, "git log search failed"),
    }
    shas.into_iter()
        .skip(offset as usize)
        .take(take as usize)
        .collect()
}

/// Resolve a hex `query` of four or more characters as a commit-sha prefix,
/// returning the full sha when it names exactly one commit.
///
/// `^{commit}` tells git which kind of object is wanted, so a prefix shared
/// with a blob or a tree still resolves. The answer must also *begin* with the
/// query: `rev-parse` reads a ref of that name before it reads a prefix, and a
/// branch called `cafe` is not the commit `cafe…` the user typed.
pub(crate) async fn resolve_commit_prefix(repo_dir: &Path, query: &str) -> Option<String> {
    if !(4..=40).contains(&query.len()) || !query.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let prefix = query.to_ascii_lowercase();
    let rev = format!("{prefix}^{{commit}}");
    run_git_line(repo_dir, &["rev-parse", "--verify", "--quiet", &rev])
        .await
        .filter(|sha| sha.starts_with(&prefix))
}

/// Run the one `git log` whose records [`parse_git_log`] reads, over the
/// commits `selection` names — a `--skip`/`-n` window for a page of the log, or
/// `--no-walk` and a list of shas for the commits a search found — narrowed to
/// the commits touching `paths` when any are given.
///
/// `paths` is its own parameter because the format arguments follow the
/// selection: a `--` inside `selection` would turn them into paths. They go
/// last, after a `--` of their own.
pub(crate) async fn read_git_log(
    repo_dir: &Path,
    selection: &[&str],
    paths: &[&str],
) -> Vec<GitLogCommit> {
    let mut args: Vec<&str> = vec![
        "log",
        // `-z` NUL-terminates each commit record so the final `%b` body
        // field can span multiple lines without a newline-split
        // mis-parsing it as a fresh commit.
        "-z",
    ];
    args.extend_from_slice(selection);
    args.extend_from_slice(&[
        // Fields are `%x1f`-delimited: sha, author name, author date
        // (short), committer name, committer email, committer date (strict
        // ISO), subject, the three Tug trailers (the arc trailer for the
        // History join badge [P09]; `Tug-Session` / `Tug-Session-Id` for
        // the session citation [P10]) — each empty when absent — then the
        // multi-line body (`%b`). A trailer's own multi-value separator is
        // `%x1e` (RS) — NOT `%x00`, which `-z` owns as the record
        // terminator.
        //
        // The arc trailer is read under **both** keys, and git accepts a
        // repeated `key=` for exactly this: `Tug-Arc:` is what this build
        // writes, and `Tug-Dash:` is what every commit already on the base
        // wears. A landed commit is never rewritten, so the retired key is
        // a read for life rather than a transition.
        //
        // After the trailers, `%D` names the commit's tags: the refs filter
        // below keeps HEAD and every branch out of it, so it reads
        // `tag: v1, tag: v2` or nothing. `%D` rather than `%(decorate:…)`,
        // which needs a newer git than Apple's Command Line Tools ship.
        //
        // Adding a field here REQUIRES widening `parse_git_log`'s `splitn`
        // cap in the same edit, or the new values glue themselves to the
        // front of every body.
        "--format=%H%x1f%an%x1f%ad%x1f%cn%x1f%ce%x1f%cI%x1f%s\
             %x1f%(trailers:key=Tug-Arc,key=Tug-Dash,valueonly,separator=%x1e)\
             %x1f%(trailers:key=Tug-Session,valueonly,separator=%x1e)\
             %x1f%(trailers:key=Tug-Session-Id,valueonly,separator=%x1e)\
             %x1f%D\
             %x1f%b",
        "--decorate-refs=refs/tags/",
        // Each commit's changed paths follow its record, so the History
        // filter can match on the files a commit touched. Paths only —
        // statuses and line counts stay on the `GIT_COMMIT_FILES` route.
        "--name-only",
        "--date=short",
    ]);
    if !paths.is_empty() {
        args.push("--");
        args.extend_from_slice(paths);
    }
    match git_records(repo_dir, &args).await {
        Ok(records) => parse_git_log(&records),
        Err(e) => {
            warn!(error = %e, "git log failed");
            Vec::new()
        }
    }
}

/// The trailer keys whose lines never belong in a displayed commit body: they
/// are machine plumbing, and every one of them is already a typed field on
/// [`GitLogCommit`]. Stripped together so the History card carries no Tug
/// trailer ink at all rather than some of it.
const TUG_TRAILER_KEYS: &[&str] = &["Tug-Session:", "Tug-Session-Id:", "Tug-Arc:", "Tug-Dash:"];

/// Remove Tug trailer lines from a `%b` body and trim the trailing whitespace
/// they leave behind.
///
/// Line-wise rather than paragraph-wise on purpose: trailers are supposed to
/// be one final block, but a hand-edited or re-drafted message can interleave
/// them with prose, and a body that keeps one stray `Tug-Session:` line is the
/// exact ink this exists to remove. Non-trailer lines are preserved verbatim,
/// including blank ones inside the body.
fn strip_tug_trailers(body: &str) -> String {
    let kept: Vec<&str> = body
        .lines()
        .filter(|line| {
            let trimmed = line.trim_start();
            !TUG_TRAILER_KEYS.iter().any(|key| trimmed.starts_with(key))
        })
        .collect();
    kept.join("\n").trim_end().to_string()
}

/// The tag names in one commit's `%D` decoration under
/// `--decorate-refs=refs/tags/`: `tag: v1, tag: v2` → `["v1", "v2"]`.
///
/// Split on the `, tag: ` that joins two entries rather than on a bare comma,
/// since a tag name may itself contain one.
fn parse_tag_decoration(raw: &str) -> Vec<String> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Vec::new();
    }
    format!(", {raw}")
        .split(", tag: ")
        .skip(1)
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(str::to_owned)
        .collect()
}

/// Parse `git log -z --name-only` output into [`GitLogCommit`]s.
///
/// `-z` NUL-terminates every chunk, and `--name-only` makes two kinds of chunk
/// share the stream: a commit's
/// `%H%x1f%an%x1f%ad%x1f%cn%x1f%ce%x1f%cI%x1f%s%x1f<3 trailers>%x1f%b` record,
/// then one chunk per changed path (git prefixes the first path of a commit
/// with a newline, which is stripped). The two are told apart by the
/// **presence** of a field separator, not by a count: a path cannot contain
/// one — `%x1f` is a control byte no checked-in path uses. Every path chunk
/// belongs to the record that most recently preceded it, so a commit with no
/// files (a merge, an empty commit) simply collects none.
///
/// Record fields, 0-indexed: 0 sha, 1 author, 2 author date, 3 committer,
/// 4 committer email, 5 committer date, 6 subject, **7 the arc trailer,
/// 8 `Tug-Session`, 9 `Tug-Session-Id`**, 10 the tag decoration (`%D`), 11 the
/// multi-line body with trailing whitespace trimmed. A trailer field is empty
/// when absent; a repeated
/// trailer's values are `%x1e`-joined and only the first is kept.
///
/// Records with fewer than seven fields (no subject) are skipped with a
/// `warn!`, and so are the paths that would have followed them. That bound is
/// **seven, not ten**, and stays there when trailer fields are added: it exists
/// because `subject` is `fields[6]`, an index the trailing fields do not move.
/// Raising it would newly reject records this parser handles today and drop
/// their paths.
fn parse_git_log(records: &[String]) -> Vec<GitLogCommit> {
    let mut commits: Vec<GitLogCommit> = Vec::new();
    // False while the paths of a record we rejected stream past, so they are
    // never misfiled onto the previous (good) commit.
    let mut collecting = false;
    for chunk in records {
        // Only the first path of each commit carries git's leading newline;
        // trimming it here costs nothing on the others.
        let chunk = chunk.trim_start_matches('\n');
        if chunk.is_empty() {
            continue;
        }
        if !chunk.contains(LOG_FIELD_SEP) {
            if collecting {
                if let Some(commit) = commits.last_mut() {
                    commit.files.push(chunk.to_string());
                }
            }
            continue;
        }
        // 12 = 11 leading fields + the body, which must stay whole. Left one
        // short, every trailer value after the cap glues itself to the front
        // of the body — a silent corruption under a green suite.
        let fields: Vec<&str> = chunk.splitn(12, LOG_FIELD_SEP).collect();
        if fields.len() < 7 {
            warn!(record = chunk, "skipping malformed git log record");
            collecting = false;
            continue;
        }
        let trailer = |index: usize| -> Option<String> {
            fields
                .get(index)
                .and_then(|raw| raw.split(LOG_TRAILER_SEP).next())
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .map(str::to_owned)
        };
        let tug_arc = trailer(7);
        let tug_session = trailer(8);
        let tug_session_id = trailer(9);
        let tags = fields
            .get(10)
            .map(|raw| parse_tag_decoration(raw))
            .unwrap_or_default();
        // `%b` retains trailer lines — git does not remove them — which is why
        // the History card showed raw trailer ink. Strip every Tug trailer so
        // the body is the message the author wrote.
        let body = fields
            .get(11)
            .map(|raw| strip_tug_trailers(raw))
            .unwrap_or_default();
        commits.push(GitLogCommit {
            sha: fields[0].to_string(),
            author: fields[1].to_string(),
            date: fields[2].to_string(),
            committer: fields[3].to_string(),
            committer_email: fields[4].to_string(),
            committer_date: fields[5].to_string(),
            subject: fields[6].to_string(),
            body,
            tug_arc,
            tug_session,
            tug_session_id,
            tags,
            files: Vec::new(),
        });
        collecting = true;
    }
    commits
}

/// Assemble a single-shot [`GitDiffSnapshot`] for a **arc range** diff — the
/// "everything this arc has done past its base" view: committed rounds plus
/// uncommitted worktree dirt ([P19], #diff-descriptor-resolution).
///
/// `repo_dir` is the checkout root (the workspace), used only to decide whether
/// there is a repository here at all; `worktree_abs` is the arc worktree's
/// **absolute** path, resolved by `arc_detail_entries_in` against the main
/// repository root and carried whole. The two are never composed: `repo_dir`
/// may itself be a linked worktree, which is not the root the arc path is
/// relative to. The diff itself is resolved by [`fetch_arc_diff`]: working
/// tree vs. merge-base when the worktree exists (rounds + dirt), else committed
/// rounds only. The snapshot's `base` field carries the human-readable range
/// `<base>...<branch>` so the document header reads correctly — it names what
/// the diff is *against*, and a scoped diff is against the same range.
///
/// `paths` is a repo-relative pathspec narrowing the diff; an **empty slice is
/// the whole range**, which is what every unscoped caller passes. A scoped
/// range is what lets the arc fold's per-file and per-directory pop-outs open
/// their own row rather than the whole arc ([P01]).
pub async fn build_arc_diff_snapshot(
    repo_dir: &Path,
    request_id: String,
    workspace_key: &str,
    worktree_abs: &str,
    base: &str,
    branch: &str,
    paths: &[String],
) -> GitDiffSnapshot {
    let range = format!("{base}...{branch}");
    if !is_within_git_worktree(repo_dir).await {
        return GitDiffSnapshot {
            request_id,
            workspace_key: workspace_key.to_string(),
            base: range,
            no_repo: true,
            file_count: 0,
            total_added: 0,
            total_removed: 0,
            files: Vec::new(),
        };
    }
    let files = match fetch_arc_diff(repo_dir, worktree_abs, base, branch, paths).await {
        Some((output, listed)) => parse_git_diff(&output, &listed),
        None => Vec::new(),
    };
    diff_snapshot(request_id, workspace_key, range, files)
}

/// Fetch an arc's "rounds + worktree dirt" diff ([P19]).
///
/// When the arc worktree exists, resolve `merge-base(<base>, <branch>)` in it
/// and diff the working tree against that base — this captures both committed
/// rounds and uncommitted dirt in one pass, while keeping upstream drift on
/// `base` out (the same committed-part semantics as `<base>...<branch>`).
/// Three-dot syntax can't include a dirty working tree, hence the two-step
/// merge-base resolution. When the worktree is absent (an arc branch without a
/// checkout), fall back to `git diff <base>...<branch>` in the repo root —
/// committed rounds only, which is then the whole truth. Returns `None` (and
/// logs) on a non-zero exit or spawn failure.
///
/// `worktree_abs` arrives absolute and is used as given; `repo_dir` is only the
/// fallback's working directory. Joining the two was the old shape and it
/// degraded silently — a missed join yields a path that is not a directory,
/// which reads as "this arc has no worktree" and quietly drops its dirt.
///
/// `paths` narrows both arms alike; an empty slice is the whole range.
pub(crate) async fn fetch_arc_diff(
    repo_dir: &Path,
    worktree_abs: &str,
    base: &str,
    branch: &str,
    paths: &[String],
) -> Option<(String, Vec<tugchanges_core::NumstatEntry>)> {
    let worktree_abs = Path::new(worktree_abs);
    if worktree_abs.is_dir() {
        let merge_base = run_git_line(worktree_abs, &["merge-base", base, branch]).await?;
        run_git_diff_against(worktree_abs, &merge_base, paths).await
    } else {
        run_git_diff_against(repo_dir, &format!("{base}...{branch}"), paths).await
    }
}

/// Run `git diff -M <target> [-- <paths…>]` in `dir` with the canonical
/// hunk-identity flags, returning stdout on success. An empty `paths` appends
/// no separator and diffs everything.
///
/// Note that `-M` rename detection is scoped along with the diff: a rename
/// whose other side falls outside the pathspec renders as an add or a delete
/// rather than as a rename. That is git's behaviour for any scoped diff.
async fn run_git_diff_against(
    dir: &Path,
    target: &str,
    paths: &[String],
) -> Option<(String, Vec<tugchanges_core::NumstatEntry>)> {
    let dir_text = dir.to_string_lossy();
    let mut args: Vec<&str> = vec!["-C", &dir_text, "diff"];
    args.extend_from_slice(HUNK_DIFF_FLAGS);
    args.extend_from_slice(&["-M", target]);
    if !paths.is_empty() {
        args.push("--");
        args.extend(paths.iter().map(String::as_str));
    }
    // The same range, listed, so its entries name the patch's chunks.
    let mut listing_args: Vec<&str> = args[2..].to_vec();
    let cut = listing_args
        .iter()
        .position(|a| *a == "--")
        .unwrap_or(listing_args.len());
    listing_args.insert(cut, "--numstat");
    let listed = git_numstat(dir, &listing_args).await.unwrap_or_default();
    let output = Command::from(tugcore::git_command())
        .env_remove("GIT_DIFF_OPTS")
        .args(&args)
        .output()
        .await;
    match output {
        Ok(o) if o.status.success() => {
            Some((String::from_utf8_lossy(&o.stdout).into_owned(), listed))
        }
        Ok(o) => {
            let stderr = String::from_utf8_lossy(&o.stderr);
            warn!(stderr = %stderr.trim_end(), target, "git diff (arc range) failed");
            None
        }
        Err(e) => {
            warn!(error = %e, "failed to execute git diff (arc range)");
            None
        }
    }
}

/// Run a git command expected to print a single line (e.g. `merge-base`,
/// `rev-parse HEAD`), returning the trimmed stdout on success, `None` otherwise.
pub(crate) async fn run_git_line(dir: &Path, args: &[&str]) -> Option<String> {
    let mut cmd = Command::from(tugcore::git_command());
    cmd.arg("-C").arg(dir).args(args);
    let output = cmd.output().await.ok()?;
    if output.status.success() {
        let line = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if line.is_empty() { None } else { Some(line) }
    } else {
        None
    }
}

/// Run a git command that may print many lines (e.g. `log`), returning the
/// full stdout on success, `None` (with a `warn!`) otherwise. The multi-line
/// counterpart to [`run_git_line`]; serves the `git log` body.
async fn run_git_capture(dir: &Path, args: &[&str]) -> Option<String> {
    let mut cmd = Command::from(tugcore::git_command());
    cmd.arg("-C").arg(dir).args(args);
    let output = cmd.output().await;
    match output {
        Ok(o) if o.status.success() => Some(String::from_utf8_lossy(&o.stdout).into_owned()),
        Ok(o) => {
            let stderr = String::from_utf8_lossy(&o.stderr);
            warn!(stderr = %stderr.trim_end(), ?args, "git command failed");
            None
        }
        Err(e) => {
            warn!(error = %e, ?args, "failed to execute git command");
            None
        }
    }
}

/// List the untracked (non-ignored) files in `repo_dir`, optionally narrowed
/// to a pathspec — the repo-relative paths `git diff HEAD` cannot show.
///
/// Every path here is handed straight back to git as the operand of a
/// `diff --no-index`, so a display-form spelling would synthesize a diff for a
/// file that does not exist. The door is what makes that impossible.
async fn list_untracked_paths(repo_dir: &Path, paths: &[String]) -> Vec<String> {
    let mut args: Vec<&str> = vec!["ls-files", "--others", "--exclude-standard"];
    if !paths.is_empty() {
        args.push("--");
        args.extend(paths.iter().map(String::as_str));
    }
    git_paths(repo_dir, &args).await.unwrap_or_default()
}

/// Synthesize a new-file unified diff for one untracked `path` via
/// `git diff --no-index -- /dev/null <path>`. Git prints the standard
/// `new file mode` / `--- /dev/null` form and exits 1 when the file has
/// content, so both 0 and 1 are success here.
async fn synthesize_untracked_diff(repo_dir: &Path, path: &str) -> Option<String> {
    let mut args: Vec<&str> = vec!["-c", "core.quotepath=false", "diff"];
    args.extend_from_slice(HUNK_DIFF_FLAGS);
    args.extend_from_slice(&["--no-index", "--", "/dev/null", path]);
    let output = Command::from(tugcore::git_command())
        .env_remove("GIT_DIFF_OPTS")
        .arg("-C")
        .arg(repo_dir)
        .args(&args)
        .output()
        .await;
    match output {
        Ok(o) if o.status.code() == Some(0) || o.status.code() == Some(1) => {
            Some(String::from_utf8_lossy(&o.stdout).into_owned())
        }
        Ok(o) => {
            let stderr = String::from_utf8_lossy(&o.stderr);
            warn!(stderr = %stderr.trim_end(), path, "git diff --no-index failed");
            None
        }
        Err(e) => {
            warn!(error = %e, path, "failed to execute git diff --no-index");
            None
        }
    }
}

/// The working-tree diff INCLUDING untracked files: `git diff HEAD` plus a
/// synthesized new-file diff per untracked path, so a file created but never
/// committed diffs like any other change. `None` only when the tracked diff
/// failed AND no untracked file produced output (a `HEAD`-less fresh repo
/// still yields its untracked files).
pub(crate) async fn fetch_git_diff_with_untracked(
    repo_dir: &Path,
    paths: &[String],
) -> Option<(String, Vec<tugchanges_core::NumstatEntry>)> {
    let tracked = fetch_git_diff(repo_dir, paths).await;
    // The tracked half's chunks are named by its own listing; each untracked
    // chunk is named by the path that synthesized it, appended in the order
    // the chunks are. So the whole list still faces the combined patch one
    // for one, which is what the positional join needs.
    let mut listed = fetch_git_diff_listing(repo_dir, paths).await;
    let mut combined = tracked.clone().unwrap_or_default();
    for path in list_untracked_paths(repo_dir, paths).await {
        if let Some(chunk) = synthesize_untracked_diff(repo_dir, &path).await {
            combined.push_str(&chunk);
            listed.push(tugchanges_core::NumstatEntry {
                path,
                old_path: None,
                added: None,
                deleted: None,
            });
        }
    }
    if tracked.is_none() && combined.is_empty() {
        None
    } else {
        Some((combined, listed))
    }
}

/// The `--numstat` listing of exactly the diff [`fetch_git_diff`] fetches.
///
/// Kept beside it rather than folded in, because the two are read by separate
/// git runs and the flags they must share are the point: a listing taken with
/// a different `-M` or a different pathspec would face a different set of
/// chunks, and the positional join would then rename files onto each other.
async fn fetch_git_diff_listing(
    repo_dir: &Path,
    paths: &[String],
) -> Vec<tugchanges_core::NumstatEntry> {
    let mut args: Vec<&str> = vec!["diff"];
    args.extend_from_slice(HUNK_DIFF_FLAGS);
    args.extend_from_slice(&["-M", "--numstat", GIT_DIFF_BASE]);
    if !paths.is_empty() {
        args.push("--");
        args.extend(paths.iter().map(String::as_str));
    }
    git_numstat(repo_dir, &args).await.unwrap_or_default()
}

/// Fetch the combined `git diff HEAD` output for the working tree, optionally
/// narrowed to a `-- <paths…>` pathspec. Returns `None` (and logs) on a
/// non-zero exit or spawn failure. Tracked files only — most callers want
/// [`fetch_git_diff_with_untracked`], which also covers created-but-never-
/// committed files.
pub(crate) async fn fetch_git_diff(repo_dir: &Path, paths: &[String]) -> Option<String> {
    let mut cmd = Command::from(tugcore::git_command());
    // Same scrub as the engine's `git_output` — hunk identity ([P06]) needs
    // both readers at one context width, and GIT_DIFF_OPTS is per-process.
    cmd.env_remove("GIT_DIFF_OPTS");
    let dir = repo_dir.to_string_lossy();
    let mut args: Vec<&str> = vec!["-C", &dir, "-c", "core.quotepath=false", "diff"];
    args.extend_from_slice(HUNK_DIFF_FLAGS);
    args.extend_from_slice(&["-M", GIT_DIFF_BASE]);
    cmd.args(&args);
    if !paths.is_empty() {
        cmd.arg("--");
        cmd.args(paths);
    }
    let output = cmd.output().await;

    match output {
        Ok(o) if o.status.success() => Some(String::from_utf8_lossy(&o.stdout).into_owned()),
        Ok(o) => {
            let stderr = String::from_utf8_lossy(&o.stderr);
            warn!(stderr = %stderr.trim_end(), "git diff command failed");
            None
        }
        Err(e) => {
            warn!(error = %e, "failed to execute git diff");
            None
        }
    }
}

/// Split combined `git diff` output into one [`GitDiffFile`] per file.
///
/// Delegates to `tugchanges_core`'s canonical
/// [`parse_unified_diff`](tugchanges_core::parse_unified_diff) ([P06]/[P08]) and
/// maps each [`DiffFile`](tugchanges_core::DiffFile) into the `tugcast_core` wire
/// type (the two structs carry identical fields — only the status enum differs).
/// The `unified` chunk text is preserved verbatim, so the frame the client
/// parses is unchanged.
///
/// Each file also carries its hunk ids ([P06] identity, computed in
/// `tugchanges_core::hunks` and nowhere else) in hunk order. Binary files have
/// no hunks; created files are left id-less on purpose — their chunk is
/// synthesized from `--no-index` rather than read out of the index, so the
/// landing engine cannot address their hunks and the client must not offer to.
pub fn parse_git_diff(output: &str, listed: &[tugchanges_core::NumstatEntry]) -> Vec<GitDiffFile> {
    tugchanges_core::parse_unified_diff_with(output, listed)
        .into_iter()
        .map(|f| {
            let hunks = if f.binary || f.status == tugchanges_core::DiffFileStatus::Added {
                Vec::new()
            } else {
                tugchanges_core::parse_hunks(&f.unified)
                    .into_iter()
                    .map(|h| h.id)
                    .collect()
            };
            GitDiffFile {
                path: f.path,
                old_path: f.old_path,
                status: map_diff_status(f.status),
                added: f.added,
                removed: f.removed,
                binary: f.binary,
                unified: f.unified,
                hunks,
                too_large: false,
            }
        })
        .collect()
}

/// Map `tugchanges_core`'s diff status to the `tugcast_core` wire enum.
fn map_diff_status(status: tugchanges_core::DiffFileStatus) -> GitDiffFileStatus {
    match status {
        tugchanges_core::DiffFileStatus::Added => GitDiffFileStatus::Added,
        tugchanges_core::DiffFileStatus::Modified => GitDiffFileStatus::Modified,
        tugchanges_core::DiffFileStatus::Deleted => GitDiffFileStatus::Deleted,
        tugchanges_core::DiffFileStatus::Renamed => GitDiffFileStatus::Renamed,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::TempDir;

    // ── parse_git_log: the Tug trailer fields and the stripped body ──────────

    const SEP: char = LOG_FIELD_SEP;

    /// Split a `git log -z` payload into the records the door would hand over,
    /// so these tests keep writing the NUL stream git actually prints while
    /// the parser reads records.
    fn z(stream: &str) -> Vec<String> {
        tugchanges_core::nul_records(stream.as_bytes()).expect("valid UTF-8 records")
    }

    /// Build a `GitStatus` from porcelain-v2 text, one record per line — what
    /// the door yields for a status with no path needing more than one.
    fn v2(output: &str) -> GitStatus {
        let records: Vec<String> = output.lines().map(str::to_owned).collect();
        git_status_wire(&tugchanges_core::parse_status_records(&records))
    }

    /// One `git log -z` record. Field order mirrors the `--format` string:
    /// sha, author, date, committer, email, committer date, subject, then the
    /// three Tug trailers, then the tag decoration (empty here), then the body.
    fn log_record(subject: &str, arc: &str, session: &str, session_id: &str, body: &str) -> String {
        [
            "0123456789abcdef0123456789abcdef01234567",
            "Ada",
            "2026-08-08",
            "Ada",
            "ada@example.com",
            "2026-08-08T09:30:00-07:00",
            subject,
            arc,
            session,
            session_id,
            "",
            body,
        ]
        .join(&SEP.to_string())
    }

    #[test]
    fn the_tag_decoration_lands_in_tags_and_leaves_the_body() {
        let record = [
            "0123456789abcdef0123456789abcdef01234567",
            "Ada",
            "2026-08-08",
            "Ada",
            "ada@example.com",
            "2026-08-08T09:30:00-07:00",
            "release",
            "",
            "",
            "",
            "tag: v1.0, tag: odd, name",
            "Body.",
        ]
        .join(&SEP.to_string());
        let commits = parse_git_log(&z(&format!("{record}\0")));
        assert_eq!(commits[0].tags, vec!["v1.0", "odd, name"]);
        assert_eq!(commits[0].body, "Body.");
        assert_eq!(parse_tag_decoration(""), Vec::<String>::new());
        assert_eq!(parse_tag_decoration("tag: v0.9.15"), vec!["v0.9.15"]);
    }

    #[test]
    fn the_session_trailers_land_in_typed_fields_and_leave_the_body() {
        const FULL_ID: &str = "f6e43925-1a2b-4c3d-8e9f-0a1b2c3d4e5f";
        let record = log_record(
            "add the thing",
            "",
            "stocky-pixie (f6e43925)",
            FULL_ID,
            &format!(
                "A real explanation\nover two lines.\n\nTug-Session: stocky-pixie (f6e43925)\nTug-Session-Id: {FULL_ID}\n"
            ),
        );
        let commits = parse_git_log(&z(&format!("{record}\0")));
        assert_eq!(commits.len(), 1);
        let c = &commits[0];
        assert_eq!(c.tug_session.as_deref(), Some("stocky-pixie (f6e43925)"));
        assert_eq!(c.tug_session_id.as_deref(), Some(FULL_ID));
        // THE assertion the `splitn` widening exists for: left at 9, both
        // trailer values glue themselves onto the front of the body and this
        // fails loudly instead of shipping trailer ink under a green suite.
        assert_eq!(c.body, "A real explanation\nover two lines.");
        assert!(!c.body.contains("Tug-Session"));
        assert_eq!(c.subject, "add the thing");
    }

    #[test]
    fn a_legacy_one_line_trailer_parses_with_no_machine_id() {
        // Legacy commits carry `<display> (<full-uuid>)` and no id trailer;
        // they live in history forever and must still resolve.
        let legacy = "web (f6e43925-1a2b-4c3d-8e9f-0a1b2c3d4e5f)";
        let record = log_record(
            "old commit",
            "",
            legacy,
            "",
            &format!("Body text.\n\nTug-Session: {legacy}\n"),
        );
        let commits = parse_git_log(&z(&format!("{record}\0")));
        assert_eq!(commits[0].tug_session.as_deref(), Some(legacy));
        assert_eq!(commits[0].tug_session_id, None);
        assert_eq!(commits[0].body, "Body text.");
    }

    #[test]
    fn body_stripping_keeps_prose_and_removes_interleaved_trailers() {
        // Trailers are supposed to be one final block; a hand-edited message
        // can interleave them, and a stray line left behind is the exact ink
        // the strip exists to remove.
        let record = log_record(
            "s",
            "tugdash/x onto main",
            "stocky-pixie (f6e43925)",
            "f6e43925-1a2b-4c3d-8e9f-0a1b2c3d4e5f",
            "First line.\nTug-Session: stocky-pixie (f6e43925)\n\nSecond paragraph.\n\nTug-Dash: tugdash/x onto main\nTug-Session-Id: f6e43925-1a2b-4c3d-8e9f-0a1b2c3d4e5f\n",
        );
        let commits = parse_git_log(&z(&format!("{record}\0")));
        assert_eq!(commits[0].body, "First line.\n\nSecond paragraph.");
        assert_eq!(
            commits[0].tug_arc.as_deref(),
            Some("tugdash/x onto main"),
            "Tug-Dash still lands as a typed field; only its body ink goes"
        );
    }

    #[test]
    fn a_commit_with_files_keeps_them_on_its_own_record() {
        // The widened record must not disturb how path chunks are filed: they
        // belong to the record that preceded them, and a subject-less record
        // still skips its paths rather than donating them to its predecessor.
        let good = log_record("first", "", "", "", "body");
        let malformed = format!("only{SEP}three{SEP}fields");
        let second = log_record("second", "", "", "", "");
        let stream = format!(
            "{good}\0\nsrc/a.rs\0src/b.rs\0{malformed}\0\norphan.rs\0{second}\0\nsrc/c.rs\0"
        );
        let commits = parse_git_log(&z(&stream));
        assert_eq!(commits.len(), 2, "the malformed record is skipped");
        assert_eq!(commits[0].subject, "first");
        assert_eq!(commits[0].files, vec!["src/a.rs", "src/b.rs"]);
        assert_eq!(commits[1].subject, "second");
        assert_eq!(
            commits[1].files,
            vec!["src/c.rs"],
            "the skipped record's path never lands on a neighbour"
        );
    }

    #[test]
    fn a_body_with_no_trailers_is_untouched() {
        let record = log_record("s", "", "", "", "Just prose.\n\nAnd more.\n");
        let commits = parse_git_log(&z(&format!("{record}\0")));
        assert_eq!(commits[0].body, "Just prose.\n\nAnd more.");
        assert_eq!(commits[0].tug_session, None);
        assert_eq!(commits[0].tug_session_id, None);
    }

    #[test]
    fn test_parse_typical_output() {
        let output = "\
# branch.oid abc123def456
# branch.head main
# branch.upstream origin/main
# branch.ab +2 -1
1 M. N... 100644 100644 100644 hash1 hash2 src/main.rs
1 .M N... 100644 100644 100644 hash3 hash4 README.md
? temp.txt
";

        let status = v2(output);
        assert_eq!(status.branch, "main");
        assert_eq!(status.ahead, 2);
        assert_eq!(status.behind, 1);
        assert_eq!(status.head_sha, "abc123def456");
        assert_eq!(status.staged.len(), 1);
        assert_eq!(status.staged[0].path, "src/main.rs");
        assert_eq!(status.staged[0].status, "M");
        assert_eq!(status.unstaged.len(), 1);
        assert_eq!(status.unstaged[0].path, "README.md");
        assert_eq!(status.unstaged[0].status, "M");
        assert_eq!(status.untracked.len(), 1);
        assert_eq!(status.untracked[0], "temp.txt");
    }

    #[test]
    fn test_parse_detached_head() {
        let output = "\
# branch.oid abc123
# branch.head (detached)
";

        let status = v2(output);
        assert_eq!(status.branch, "(detached)");
        assert_eq!(status.head_sha, "abc123");
        assert_eq!(status.ahead, 0);
        assert_eq!(status.behind, 0);
        assert_eq!(status.staged.len(), 0);
        assert_eq!(status.unstaged.len(), 0);
        assert_eq!(status.untracked.len(), 0);
    }

    #[test]
    fn test_parse_clean_repo() {
        let output = "\
# branch.oid abc123
# branch.head main
";

        let status = v2(output);
        assert_eq!(status.branch, "main");
        assert_eq!(status.head_sha, "abc123");
        assert_eq!(status.ahead, 0);
        assert_eq!(status.behind, 0);
        assert_eq!(status.staged.len(), 0);
        assert_eq!(status.unstaged.len(), 0);
        assert_eq!(status.untracked.len(), 0);
    }

    #[test]
    fn test_parse_renamed_files() {
        let output = "\
# branch.oid abc123
# branch.head main
2 R. N... 100644 100644 100644 hash1 hash2 R100 new_name.rs
old_name.rs
";

        let status = v2(output);
        assert_eq!(status.staged.len(), 1);
        assert_eq!(status.staged[0].status, "R");
        assert_eq!(status.staged[0].path, "new_name.rs");
    }

    #[test]
    fn test_parse_ahead_behind() {
        let output = "\
# branch.oid abc123
# branch.head feature
# branch.ab +5 -3
";

        let status = v2(output);
        assert_eq!(status.ahead, 5);
        assert_eq!(status.behind, 3);
    }

    #[test]
    fn test_parse_no_upstream() {
        let output = "\
# branch.oid abc123
# branch.head feature
";

        let status = v2(output);
        assert_eq!(status.ahead, 0);
        assert_eq!(status.behind, 0);
    }

    #[test]
    fn test_parse_staged_and_unstaged_same_file() {
        let output = "\
# branch.oid abc123
# branch.head main
1 MM N... 100644 100644 100644 hash1 hash2 src/lib.rs
";

        let status = v2(output);
        assert_eq!(status.staged.len(), 1);
        assert_eq!(status.staged[0].path, "src/lib.rs");
        assert_eq!(status.staged[0].status, "M");
        assert_eq!(status.unstaged.len(), 1);
        assert_eq!(status.unstaged[0].path, "src/lib.rs");
        assert_eq!(status.unstaged[0].status, "M");
    }

    #[test]
    fn test_diff_comparison_skips_unchanged() {
        let status1 = GitStatus {
            branch: "main".to_string(),
            ahead: 0,
            behind: 0,
            staged: vec![],
            unstaged: vec![],
            untracked: vec![],
            head_sha: "abc123".to_string(),
            head_message: "Initial commit".to_string(),
        };

        let status2 = GitStatus {
            branch: "main".to_string(),
            ahead: 0,
            behind: 0,
            staged: vec![],
            unstaged: vec![],
            untracked: vec![],
            head_sha: "abc123".to_string(),
            head_message: "Initial commit".to_string(),
        };

        assert_eq!(status1, status2);

        let mut status3 = status1.clone();
        status3.ahead = 1;
        assert_ne!(status1, status3);
    }

    // -- is_within_git_worktree gate (skip git poll for non-repos) --

    #[tokio::test]
    async fn test_is_within_git_worktree_false_for_plain_dir() {
        let temp = TempDir::new().unwrap();
        assert!(!is_within_git_worktree(temp.path()).await);
    }

    #[tokio::test]
    async fn test_is_within_git_worktree_true_for_repo_and_subdir() {
        let temp = TempDir::new().unwrap();
        let repo = temp.path();
        GitFixture::init(repo);
        assert!(is_within_git_worktree(repo).await, "repo root");

        let sub = repo.join("a").join("b");
        fs::create_dir_all(&sub).unwrap();
        assert!(
            is_within_git_worktree(&sub).await,
            "a subdir of a repo must walk up to the ancestor .git",
        );
    }

    // -- git diff sourcing ([#step-10a]) --

    const MODIFIED: &str = "\
diff --git a/src/main.rs b/src/main.rs
index 1234567..89abcde 100644
--- a/src/main.rs
+++ b/src/main.rs
@@ -1,3 +1,4 @@
 fn main() {
-    println!(\"old\");
+    println!(\"new\");
+    println!(\"added\");
 }
";

    const ADDED: &str = "\
diff --git a/new.txt b/new.txt
new file mode 100644
index 0000000..3b18e51
--- /dev/null
+++ b/new.txt
@@ -0,0 +1,2 @@
+line one
+line two
";

    const DELETED: &str = "\
diff --git a/gone.txt b/gone.txt
deleted file mode 100644
index 3b18e51..0000000
--- a/gone.txt
+++ /dev/null
@@ -1,2 +0,0 @@
-bye one
-bye two
";

    const RENAMED_PURE: &str = "\
diff --git a/old_name.txt b/new_name.txt
similarity index 100%
rename from old_name.txt
rename to new_name.txt
";

    const RENAMED_EDITED: &str = "\
diff --git a/a.txt b/b.txt
similarity index 80%
rename from a.txt
rename to b.txt
index 1111111..2222222 100644
--- a/a.txt
+++ b/b.txt
@@ -1,2 +1,2 @@
 keep
-old line
+new line
";

    const BINARY: &str = "\
diff --git a/img.png b/img.png
index 1111111..2222222 100644
Binary files a/img.png and b/img.png differ
";

    #[test]
    fn test_parse_diff_modified() {
        let files = parse_git_diff(MODIFIED, &[]);
        assert_eq!(files.len(), 1);
        let f = &files[0];
        assert_eq!(f.path, "src/main.rs");
        assert_eq!(f.old_path, None);
        assert_eq!(f.status, GitDiffFileStatus::Modified);
        assert_eq!(f.added, 2);
        assert_eq!(f.removed, 1);
        assert!(!f.binary);
        // The unified chunk is preserved verbatim (preamble through hunks).
        assert!(
            f.unified
                .starts_with("diff --git a/src/main.rs b/src/main.rs")
        );
        assert!(f.unified.contains("@@ -1,3 +1,4 @@"));
    }

    #[test]
    fn test_parse_diff_added() {
        let files = parse_git_diff(ADDED, &[]);
        assert_eq!(files.len(), 1);
        let f = &files[0];
        assert_eq!(f.path, "new.txt");
        assert_eq!(f.status, GitDiffFileStatus::Added);
        assert_eq!(f.added, 2);
        assert_eq!(f.removed, 0);
    }

    #[test]
    fn test_hunk_ids_are_served_in_order_and_agree_with_the_library() {
        let two_hunk = "\
diff --git a/src/main.rs b/src/main.rs
index 1111111..2222222 100644
--- a/src/main.rs
+++ b/src/main.rs
@@ -1,3 +1,4 @@
 fn main() {
-    let a = 1;
+    let a = 2;
+    let b = 3;
 }
@@ -20,2 +21,2 @@
 fn other() {
-    old();
+    new();
";
        let files = parse_git_diff(two_hunk, &[]);
        let f = &files[0];
        let library = tugchanges_core::parse_hunks(&f.unified);
        assert_eq!(library.len(), 2);
        assert_eq!(
            f.hunks,
            library.iter().map(|h| h.id.clone()).collect::<Vec<_>>(),
            "the feed serves exactly the library's ids, in hunk order"
        );
    }

    #[test]
    fn test_no_hunk_ids_for_created_or_binary_files() {
        // A created file's diff is synthesized, not read from the index, so no
        // hunk of it is electable at landing time.
        assert!(parse_git_diff(ADDED, &[])[0].hunks.is_empty());
        assert!(parse_git_diff(BINARY, &[])[0].hunks.is_empty());
    }

    #[test]
    fn test_parse_diff_deleted() {
        let files = parse_git_diff(DELETED, &[]);
        assert_eq!(files.len(), 1);
        let f = &files[0];
        // Path comes from the `--- a/…` side; `+++ /dev/null` is skipped.
        assert_eq!(f.path, "gone.txt");
        assert_eq!(f.status, GitDiffFileStatus::Deleted);
        assert_eq!(f.added, 0);
        assert_eq!(f.removed, 2);
    }

    #[test]
    fn test_parse_diff_renamed_pure() {
        let files = parse_git_diff(RENAMED_PURE, &[]);
        assert_eq!(files.len(), 1);
        let f = &files[0];
        assert_eq!(f.path, "new_name.txt");
        assert_eq!(f.old_path.as_deref(), Some("old_name.txt"));
        assert_eq!(f.status, GitDiffFileStatus::Renamed);
        assert_eq!(f.added, 0);
        assert_eq!(f.removed, 0);
    }

    #[test]
    fn test_parse_diff_renamed_with_edits() {
        let files = parse_git_diff(RENAMED_EDITED, &[]);
        assert_eq!(files.len(), 1);
        let f = &files[0];
        assert_eq!(f.path, "b.txt");
        assert_eq!(f.old_path.as_deref(), Some("a.txt"));
        assert_eq!(f.status, GitDiffFileStatus::Renamed);
        assert_eq!(f.added, 1);
        assert_eq!(f.removed, 1);
    }

    #[test]
    fn test_parse_diff_binary() {
        let files = parse_git_diff(BINARY, &[]);
        assert_eq!(files.len(), 1);
        let f = &files[0];
        // No `---`/`+++` lines — path falls back to the `diff --git` header.
        assert_eq!(f.path, "img.png");
        assert_eq!(f.status, GitDiffFileStatus::Modified);
        assert!(f.binary);
        assert_eq!(f.added, 0);
        assert_eq!(f.removed, 0);
    }

    #[test]
    fn test_parse_diff_multifile_order_preserved() {
        let combined = format!("{MODIFIED}{ADDED}{DELETED}");
        let files = parse_git_diff(&combined, &[]);
        let paths: Vec<&str> = files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, vec!["src/main.rs", "new.txt", "gone.txt"]);
        assert_eq!(files[0].status, GitDiffFileStatus::Modified);
        assert_eq!(files[1].status, GitDiffFileStatus::Added);
        assert_eq!(files[2].status, GitDiffFileStatus::Deleted);
    }

    #[test]
    fn test_parse_diff_empty() {
        assert!(parse_git_diff("", &[]).is_empty());
    }

    use tugcore::test_fixtures::git::{GitFixture, git};

    /// Initialize a committed git repo with three tracked files.
    async fn init_diff_fixture_repo() -> TempDir {
        let temp = TempDir::new().unwrap();
        let repo = temp.path().to_path_buf();
        GitFixture::init(&repo);
        // The identity the snapshot tests read back, so it is set here rather
        // than taken from the fixture.
        git(&repo, &["config", "user.name", "test"]);
        git(&repo, &["config", "user.email", "test@test.com"]);
        fs::write(repo.join("keep.txt"), "v1\n").unwrap();
        fs::write(repo.join("del.txt"), "delete me\n").unwrap();
        fs::write(repo.join("ren_src.txt"), "rename me\n").unwrap();
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-m", "init"]);
        temp
    }

    #[tokio::test]
    async fn test_build_git_diff_snapshot_covers_all_statuses() {
        let temp = init_diff_fixture_repo().await;
        let repo = temp.path().to_path_buf();

        // Modify, delete, rename, and add — one of each status.
        fs::write(repo.join("keep.txt"), "v2\n").unwrap();
        git(&repo, &["rm", "del.txt"]);
        git(&repo, &["mv", "ren_src.txt", "ren_dst.txt"]);
        fs::write(repo.join("new.txt"), "fresh line\n").unwrap();
        git(&repo, &["add", "-A"]);

        let snapshot = build_git_diff_snapshot(&repo, "req-42".to_string(), "ws-key", &[]).await;

        assert_eq!(snapshot.request_id, "req-42");
        assert_eq!(snapshot.workspace_key, "ws-key");
        assert_eq!(snapshot.base, "HEAD");
        assert_eq!(snapshot.file_count, 4, "modify + delete + rename + add");
        assert_eq!(snapshot.file_count as usize, snapshot.files.len());

        let by_path = |p: &str| snapshot.files.iter().find(|f| f.path == p).unwrap();
        assert_eq!(by_path("keep.txt").status, GitDiffFileStatus::Modified);
        assert_eq!(by_path("new.txt").status, GitDiffFileStatus::Added);
        assert_eq!(by_path("del.txt").status, GitDiffFileStatus::Deleted);
        let renamed = by_path("ren_dst.txt");
        assert_eq!(renamed.status, GitDiffFileStatus::Renamed);
        assert_eq!(renamed.old_path.as_deref(), Some("ren_src.txt"));

        // Summary totals equal the sum across files (header == body).
        let summed_added: u32 = snapshot.files.iter().map(|f| f.added).sum();
        let summed_removed: u32 = snapshot.files.iter().map(|f| f.removed).sum();
        assert_eq!(snapshot.total_added, summed_added);
        assert_eq!(snapshot.total_removed, summed_removed);
    }

    #[tokio::test]
    async fn test_build_git_diff_snapshot_scoped_paths_narrow_the_diff() {
        let temp = init_diff_fixture_repo().await;
        let repo = temp.path().to_path_buf();

        // Two dirty tracked files; the pathspec selects exactly one.
        fs::write(repo.join("keep.txt"), "v2\n").unwrap();
        fs::write(repo.join("ren_src.txt"), "also changed\n").unwrap();

        let scoped = build_git_diff_snapshot(
            &repo,
            "req-scoped".to_string(),
            "ws",
            &["keep.txt".to_string()],
        )
        .await;
        assert_eq!(scoped.file_count, 1, "pathspec narrows to the one file");
        assert_eq!(scoped.files[0].path, "keep.txt");

        // Totals reflect only the scoped file.
        let whole = build_git_diff_snapshot(&repo, "req-whole".to_string(), "ws", &[]).await;
        assert_eq!(whole.file_count, 2, "empty pathspec keeps the whole tree");
        assert!(scoped.total_added <= whole.total_added);
    }

    #[tokio::test]
    async fn test_build_git_diff_snapshot_includes_untracked_files() {
        let temp = init_diff_fixture_repo().await;
        let repo = temp.path().to_path_buf();

        // One tracked modification and one untracked file — NOT `git add`ed,
        // so `git diff HEAD` alone would miss it.
        fs::write(repo.join("keep.txt"), "v2\n").unwrap();
        fs::write(repo.join("fresh.txt"), "line one\nline two\n").unwrap();

        let snapshot = build_git_diff_snapshot(&repo, "req-ut".to_string(), "ws", &[]).await;
        assert_eq!(snapshot.file_count, 2, "tracked change + untracked file");
        let fresh = snapshot
            .files
            .iter()
            .find(|f| f.path == "fresh.txt")
            .unwrap();
        assert_eq!(fresh.status, GitDiffFileStatus::Added);
        assert_eq!(fresh.added, 2);
        assert_eq!(fresh.removed, 0);
        assert!(fresh.unified.contains("+line one"));

        // A pathspec narrows untracked synthesis like any other path.
        let scoped = build_git_diff_snapshot(
            &repo,
            "req-ut-scoped".to_string(),
            "ws",
            &["fresh.txt".to_string()],
        )
        .await;
        assert_eq!(scoped.file_count, 1);
        assert_eq!(scoped.files[0].path, "fresh.txt");
    }

    /// Text whose diff alone is over the reply's budget.
    fn oversized_text() -> String {
        "0123456789abcdef0123456789abcde\n".repeat(DIFF_BODY_BUDGET / 32 + 1)
    }

    /// `big` keeps its row and counts without its text, `small` keeps its text,
    /// and the whole reply is one a page accepts.
    fn assert_only_the_big_file_is_marked(snapshot: &GitDiffSnapshot, big: &str, small: &str) {
        let by_path = |p: &str| snapshot.files.iter().find(|f| f.path == p).unwrap();
        let marked = by_path(big);
        let lines = oversized_text().lines().count() as u32;
        assert!(marked.too_large);
        assert!(marked.unified.is_empty());
        assert_eq!(marked.status, GitDiffFileStatus::Added);
        assert_eq!(marked.added, lines);
        assert!(snapshot.total_added > lines, "the totals count both files");
        let kept = by_path(small);
        assert!(!kept.too_large);
        assert!(kept.unified.contains("@@"));
        assert!(encoded_len(snapshot) < tugcast_core::MAX_PAYLOAD_SIZE);
    }

    #[tokio::test]
    async fn a_large_untracked_file_costs_only_its_own_diff() {
        let temp = init_diff_fixture_repo().await;
        let repo = temp.path();
        // First in git's order, so admission by order would starve the other.
        fs::write(repo.join("a-big.txt"), oversized_text()).unwrap();
        fs::write(repo.join("small.txt"), "one\n").unwrap();
        let snapshot = build_git_diff_snapshot(repo, "r".to_string(), "ws", &[]).await;
        assert_only_the_big_file_is_marked(&snapshot, "a-big.txt", "small.txt");
    }

    #[tokio::test]
    async fn a_large_file_in_a_commit_costs_only_its_own_diff() {
        let temp = init_diff_fixture_repo().await;
        let repo = temp.path();
        fs::write(repo.join("a-big.txt"), oversized_text()).unwrap();
        fs::write(repo.join("small.txt"), "one\n").unwrap();
        git(repo, &["add", "-A"]);
        git(repo, &["commit", "-m", "big"]);
        let sha = run_git_line(repo, &["rev-parse", "HEAD"]).await.unwrap();
        let snapshot = build_commit_diff_snapshot(repo, "r".to_string(), "ws", &sha, &[]).await;
        assert_only_the_big_file_is_marked(&snapshot, "a-big.txt", "small.txt");
    }

    #[tokio::test]
    async fn a_large_file_in_an_arc_costs_only_its_own_diff() {
        let (temp, worktree_abs) = init_arc_fixture_repo().await;
        let worktree = Path::new(&worktree_abs);
        fs::write(worktree.join("a-big.txt"), oversized_text()).unwrap();
        git(worktree, &["add", "-A"]);
        git(worktree, &["commit", "-m", "round 2"]);
        let snapshot = build_arc_diff_snapshot(
            temp.path(),
            "r".to_string(),
            "ws",
            &worktree_abs,
            "main",
            "tugarc/demo",
            &[],
        )
        .await;
        assert_only_the_big_file_is_marked(&snapshot, "a-big.txt", "round.txt");
    }

    #[test]
    fn the_budget_counts_encoded_bytes_and_keeps_every_hunk_id() {
        let mut files = parse_git_diff(&format!("{MODIFIED}{DELETED}"), &[]);
        // A control byte is one byte in memory and six on the wire.
        files[0].unified.push_str(&"\u{1}".repeat(100));
        assert!(files[0].unified.len() + 500 < encoded_len(&files[0].unified));
        let ids: Vec<Vec<String>> = files.iter().map(|f| f.hunks.clone()).collect();
        assert!(ids.iter().all(|h| !h.is_empty()));
        let whole: usize = files
            .iter()
            .map(|f| encoded_len(&f.hunks) + encoded_len(&f.unified))
            .sum();

        bound_diff_bodies(&mut files, whole);
        assert!(files.iter().all(|f| !f.too_large && !f.unified.is_empty()));

        bound_diff_bodies(&mut files, whole - 1);
        assert!(files[0].too_large && files[0].unified.is_empty());
        assert!(!files[1].too_large && !files[1].unified.is_empty());
        let kept: Vec<Vec<String>> = files.iter().map(|f| f.hunks.clone()).collect();
        assert_eq!(kept, ids);
    }

    #[tokio::test]
    async fn a_hash_that_names_no_commit_is_an_empty_snapshot_not_an_error() {
        let temp = init_diff_fixture_repo().await;
        let repo = temp.path().to_path_buf();

        // A session id's first eight hex digits, the shape the annotator
        // asks about most.
        let missing =
            build_commit_files_snapshot(&repo, "req-m".to_string(), "ws", "580990c5", None).await;
        assert!(!missing.no_repo);
        assert_eq!(missing.sha, "580990c5");
        assert!(missing.files.is_empty());
        assert!(missing.subject.is_empty());
        assert!(missing.full_sha.is_empty());
        assert!(missing.root.is_empty());
        assert!(missing.author.is_empty());
        assert!(missing.date.is_empty());
        assert!(missing.body.is_empty());
        assert!(missing.author_email.is_empty());
        assert!(missing.author_date.is_empty());

        // The same call on a real sha still describes it.
        let sha = run_git_line(&repo, &["rev-parse", "HEAD"]).await.unwrap();
        let found = build_commit_files_snapshot(&repo, "req-f".to_string(), "ws", &sha, None).await;
        assert!(!found.subject.is_empty());
        assert!(!found.files.is_empty());
        assert_eq!(found.full_sha, sha);
        assert_eq!(found.root, repo.to_string_lossy());
    }

    #[test]
    fn a_commit_files_query_searches_elsewhere_only_when_it_says_so() {
        let plain: CommitFilesQuery =
            serde_json::from_str(r#"{"root":"/p","requestId":"gcf-1-1","sha":"abc1234"}"#).unwrap();
        assert_eq!(
            (plain.request_id.as_str(), plain.sha.as_str()),
            ("gcf-1-1", "abc1234")
        );
        assert!(!plain.elsewhere);
        assert_eq!(plain.session, None);

        let prose: CommitFilesQuery = serde_json::from_str(
            r#"{"root":"/p","requestId":"a-1","sha":"abc1234","elsewhere":true,"session":"s-1"}"#,
        )
        .unwrap();
        assert!(prose.elsewhere);
        assert_eq!(prose.session.as_deref(), Some("s-1"));
        let post: CommitFilesQuery =
            serde_json::from_str(r#"{"elsewhere":true,"session":null}"#).unwrap();
        assert_eq!(post.session, None);
    }

    /// A commit of another project is answered with that project's root and the
    /// commit's full sha, and only to a query that asked for the search.
    #[tokio::test]
    async fn a_commit_found_elsewhere_names_its_own_repository() {
        let home = init_diff_fixture_repo().await;
        let other = init_diff_fixture_repo().await;
        fs::write(other.path().join("keep.txt"), "theirs\n").unwrap();
        git(other.path(), &["commit", "-am", "another project's change"]);
        let sha = git(other.path(), &["rev-parse", "HEAD"]).trim().to_string();
        let plain = TempDir::new().unwrap();

        let ledgers = TempDir::new().unwrap();
        let changes_db = tugcore::test_fixtures::ledgers(ledgers.path()).changes_db();
        tugcore::test_fixtures::Ledgers::at(ledgers.path())
            .changes()
            .execute(
                "INSERT INTO file_events
                    (tug_session_id, tool_use_id, file_path, tool_name, op, origin, project_dir, at)
                 VALUES ('s-1', 't-1', 'keep.txt', 'Write', 'edit', 'exact', ?1, 1)",
                [other.path().to_string_lossy()],
            )
            .unwrap();
        let search =
            commit_search::CommitSearch::new(changes_db, ledgers.path().join("session_index.db"));
        let ask = |dir: &Path, elsewhere: bool, session: Option<&'static str>| {
            let (dir, search, short) = (dir.to_path_buf(), &search, sha[..8].to_string());
            async move {
                let elsewhere = elsewhere.then_some(Elsewhere { search, session });
                build_commit_files_snapshot(&dir, "req".to_string(), "ws", &short, elsewhere).await
            }
        };

        let unasked = ask(home.path(), false, Some("s-1")).await;
        assert!(unasked.full_sha.is_empty() && unasked.root.is_empty());
        assert!(ask(home.path(), true, None).await.full_sha.is_empty());

        let found = ask(home.path(), true, Some("s-1")).await;
        assert_eq!(found.sha, sha[..8]);
        assert_eq!(found.full_sha, sha);
        assert_eq!(found.subject, "another project's change");
        assert_eq!(found.files.len(), 1);
        let root = crate::path_resolver::CanonicalPath::from_raw(other.path());
        assert_eq!(found.root, root.as_str());
        assert_eq!(found.workspace_key, "ws");

        // A project that is no repository can still talk about one that is.
        let from_plain = ask(plain.path(), true, Some("s-1")).await;
        assert!(!from_plain.no_repo);
        assert_eq!(from_plain.root, root.as_str());
        assert!(ask(plain.path(), false, None).await.no_repo);
    }

    /// A commit with no changed files is still a commit.
    #[tokio::test]
    async fn an_empty_commit_is_told_from_a_missing_one() {
        let temp = init_diff_fixture_repo().await;
        git(temp.path(), &["commit", "--allow-empty", "-m", "empty"]);
        let sha = git(temp.path(), &["rev-parse", "HEAD"]).trim().to_string();
        let snap =
            build_commit_files_snapshot(temp.path(), "req-e".to_string(), "ws", &sha, None).await;
        assert!(snap.files.is_empty());
        assert_eq!(snap.full_sha, sha);
        assert_eq!(snap.subject, "empty");
    }

    /// The one `git show` reads a commit's files exactly as the two reads it
    /// replaced did — a modify, a delete, a rename and an add, each with its
    /// status word and counts.
    #[tokio::test]
    async fn one_show_reads_the_files_the_two_reads_did() {
        let temp = init_diff_fixture_repo().await;
        let repo = temp.path().to_path_buf();
        fs::write(repo.join("keep.txt"), "v2\nmore\n").unwrap();
        fs::remove_file(repo.join("del.txt")).unwrap();
        git(&repo, &["mv", "ren_src.txt", "ren_dst.txt"]);
        fs::write(repo.join("added.txt"), "new\n").unwrap();
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-m", "every status"]);
        let sha = run_git_line(&repo, &["rev-parse", "HEAD"]).await.unwrap();

        let two_reads = git_file_stats(
            &repo,
            &["show", "--numstat", "--format=", &sha],
            &["show", "--name-status", "--format=", &sha],
        )
        .await
        .unwrap();
        let (header, one_show) = tugchanges_core::read_commit_show(&repo, &sha, "%s", &[])
            .unwrap()
            .unwrap();
        assert_eq!(header.trim_end(), "every status");
        assert_eq!(one_show, two_reads);
        let statuses: std::collections::BTreeSet<&str> =
            one_show.iter().map(|f| f.status.as_str()).collect();
        assert_eq!(
            statuses,
            ["created", "deleted", "modified", "renamed"].into()
        );
    }

    /// A sha asked about again is answered from the cache: with the object
    /// store moved away, git can no longer read the commit, and the second
    /// answer is the first one all the same.
    #[tokio::test]
    async fn a_commit_asked_twice_is_read_once() {
        let temp = init_diff_fixture_repo().await;
        let repo = temp.path().to_path_buf();
        let sha = run_git_line(&repo, &["rev-parse", "HEAD"]).await.unwrap();
        let first = build_commit_files_snapshot(&repo, "req-1".to_string(), "ws", &sha, None).await;
        assert_eq!(first.subject, "init");

        let objects = repo.join(".git").join("objects");
        fs::rename(&objects, repo.join("objects-away")).unwrap();
        assert!(
            tugchanges_core::read_commit_show(&repo, &sha, "%s", &[])
                .unwrap()
                .is_none(),
            "git cannot read the commit now"
        );
        let short = sha[..9].to_ascii_uppercase();
        let again = build_commit_files_snapshot(&repo, "req-2".to_string(), "ws", &sha, None).await;
        assert_eq!(again.request_id, "req-2");
        assert_eq!(
            (again.subject, again.files),
            (first.subject.clone(), first.files.clone())
        );
        // A miss is remembered too, for a while, under its own key.
        let miss =
            build_commit_files_snapshot(&repo, "req-3".to_string(), "ws", &short, None).await;
        assert!(miss.subject.is_empty());
        fs::rename(repo.join("objects-away"), &objects).unwrap();
        let still =
            build_commit_files_snapshot(&repo, "req-4".to_string(), "ws", &short, None).await;
        assert!(still.subject.is_empty(), "a miss is believed for a while");
    }

    #[tokio::test]
    async fn a_commit_files_snapshot_carries_the_whole_message_and_identity() {
        let temp = init_diff_fixture_repo().await;
        let repo = temp.path().to_path_buf();

        // A body with a blank line and a trailer — the shape a reader has to
        // get back verbatim, and the one field in the header capture that
        // carries newlines of its own.
        fs::write(repo.join("keep.txt"), "v2\n").unwrap();
        git(&repo, &["add", "-A"]);
        git(
            &repo,
            &[
                "commit",
                "-m",
                "widen the reply",
                "-m",
                "The card fills its masthead from the one round trip.",
                "-m",
                "Tug-Session: test (1a2b3c4d)",
            ],
        );

        let sha = run_git_line(&repo, &["rev-parse", "HEAD"]).await.unwrap();
        let snap = build_commit_files_snapshot(&repo, "req-w".to_string(), "ws", &sha, None).await;

        assert_eq!(snap.subject, "widen the reply");
        assert_eq!(
            snap.body,
            "The card fills its masthead from the one round trip.\n\nTug-Session: test (1a2b3c4d)",
            "the body survives the unit-separator split with its newlines"
        );
        assert_eq!(snap.author, "test");
        assert_eq!(snap.author_email, "test@test.com");
        // `date` stays day-only; `author_date` carries the time beside it.
        assert_eq!(snap.date.len(), 10, "YYYY-MM-DD");
        assert!(
            snap.author_date.starts_with(&snap.date) && snap.author_date.contains('T'),
            "strict ISO 8601, not the short date: {}",
            snap.author_date
        );
        assert_eq!(snap.files.len(), 1);
    }

    #[tokio::test]
    async fn test_build_commit_diff_snapshot_diffs_one_commit() {
        let temp = init_diff_fixture_repo().await;
        let repo = temp.path().to_path_buf();

        // A second commit: modify one file, add another.
        fs::write(repo.join("keep.txt"), "v2\n").unwrap();
        fs::write(repo.join("born.txt"), "hello\n").unwrap();
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-m", "second"]);
        let sha = run_git_line(&repo, &["rev-parse", "HEAD"]).await.unwrap();

        let snapshot =
            build_commit_diff_snapshot(&repo, "req-c".to_string(), "ws", &sha, &[]).await;
        assert_eq!(snapshot.base, sha);
        assert_eq!(snapshot.file_count, 2);
        let by_path = |p: &str| snapshot.files.iter().find(|f| f.path == p).unwrap();
        assert_eq!(by_path("keep.txt").status, GitDiffFileStatus::Modified);
        assert_eq!(by_path("born.txt").status, GitDiffFileStatus::Added);

        // A pathspec scopes the commit diff to one row's file.
        let scoped = build_commit_diff_snapshot(
            &repo,
            "req-c-scoped".to_string(),
            "ws",
            &sha,
            &["born.txt".to_string()],
        )
        .await;
        assert_eq!(scoped.file_count, 1);
        assert_eq!(scoped.files[0].path, "born.txt");

        // The root commit diffs against the empty tree (`--root`).
        let root_sha = run_git_line(&repo, &["rev-list", "--max-parents=0", "HEAD"])
            .await
            .unwrap();
        let root =
            build_commit_diff_snapshot(&repo, "req-root".to_string(), "ws", &root_sha, &[]).await;
        assert_eq!(root.file_count, 3, "the three files of the init commit");
        assert!(
            root.files
                .iter()
                .all(|f| f.status == GitDiffFileStatus::Added)
        );

        // A vanished sha degrades to an empty snapshot, not an error.
        let gone = build_commit_diff_snapshot(
            &repo,
            "req-gone".to_string(),
            "ws",
            "0000000000000000000000000000000000000000",
            &[],
        )
        .await;
        assert!(!gone.no_repo);
        assert_eq!(gone.file_count, 0);
    }

    #[tokio::test]
    async fn test_build_git_diff_snapshot_clean_tree_is_empty() {
        let temp = init_diff_fixture_repo().await;
        let snapshot =
            build_git_diff_snapshot(temp.path(), "req-clean".to_string(), "ws", &[]).await;
        assert!(!snapshot.no_repo, "a real repo is not flagged no_repo");
        assert_eq!(snapshot.file_count, 0);
        assert!(snapshot.files.is_empty());
        assert_eq!(snapshot.total_added, 0);
        assert_eq!(snapshot.total_removed, 0);
    }

    #[tokio::test]
    async fn test_build_git_diff_snapshot_non_repo_flags_no_repo() {
        // A plain dir (never `git init`ed) is flagged no_repo, not "clean".
        let temp = TempDir::new().unwrap();
        let snapshot =
            build_git_diff_snapshot(temp.path(), "req-norepo".to_string(), "ws", &[]).await;
        assert!(snapshot.no_repo, "a non-git dir must set no_repo");
        assert_eq!(snapshot.file_count, 0);
        assert!(snapshot.files.is_empty());
    }

    /// A repo on `main` with a base commit, a `tugarc/demo` branch that adds
    /// `round.txt` in a checked-out worktree under `.tug/worktrees/`, tracked worktree
    /// dirt on `keep.txt`, and a later main-only commit that must stay out of
    /// the arc range (merge-base semantics).
    ///
    /// Returns the arc worktree's **absolute** path, which is what the wire
    /// carries and what `build_arc_diff_snapshot` takes.
    async fn init_arc_fixture_repo() -> (TempDir, String) {
        let temp = TempDir::new().unwrap();
        let repo = temp.path().to_path_buf();
        GitFixture::init(&repo);
        fs::write(repo.join("keep.txt"), "base\n").unwrap();
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-m", "base"]);

        // The arc branch + its worktree under `.tug/worktrees/`.
        git(&repo, &["branch", "tugarc/demo"]);
        git(&repo, &["config", "branch.tugarc/demo.tugbase", "main"]);
        let worktree_rel = ".tug/worktrees/demo";
        git(&repo, &["worktree", "add", worktree_rel, "tugarc/demo"]);
        let worktree_abs = repo.join(worktree_rel);

        // One committed round in the worktree: add round.txt.
        fs::write(worktree_abs.join("round.txt"), "round\n").unwrap();
        git(&worktree_abs, &["add", "-A"]);
        git(&worktree_abs, &["commit", "-m", "round 1"]);

        // Tracked worktree dirt: modify keep.txt (uncommitted).
        fs::write(worktree_abs.join("keep.txt"), "base\ndirt\n").unwrap();

        // A later commit on main only — must NOT appear in the arc range.
        fs::write(repo.join("mainonly.txt"), "upstream\n").unwrap();
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-m", "main drift"]);

        (temp, worktree_abs.to_string_lossy().into_owned())
    }

    #[tokio::test]
    async fn test_build_arc_diff_snapshot_rounds_plus_dirt() {
        let (temp, worktree_abs) = init_arc_fixture_repo().await;
        let snapshot = build_arc_diff_snapshot(
            temp.path(),
            "req-arc".to_string(),
            "ws-key",
            &worktree_abs,
            "main",
            "tugarc/demo",
            &[],
        )
        .await;

        assert!(!snapshot.no_repo);
        assert_eq!(snapshot.request_id, "req-arc");
        assert_eq!(
            snapshot.base, "main...tugarc/demo",
            "header carries the range"
        );
        let paths: Vec<&str> = snapshot.files.iter().map(|f| f.path.as_str()).collect();
        assert!(paths.contains(&"round.txt"), "committed round: {paths:?}");
        assert!(paths.contains(&"keep.txt"), "worktree dirt: {paths:?}");
        assert!(
            !paths.contains(&"mainonly.txt"),
            "upstream drift on base stays out (merge-base): {paths:?}"
        );
    }

    #[tokio::test]
    async fn test_build_arc_diff_snapshot_no_worktree_falls_back_to_committed_rounds() {
        let (temp, _worktree_abs) = init_arc_fixture_repo().await;
        // A worktree path that does not exist forces the committed-only fallback.
        let snapshot = build_arc_diff_snapshot(
            temp.path(),
            "req-arc-2".to_string(),
            "ws-key",
            "/nonexistent/tugtree/does-not-exist",
            "main",
            "tugarc/demo",
            &[],
        )
        .await;

        let paths: Vec<&str> = snapshot.files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(
            paths,
            ["round.txt"],
            "committed round only, no dirt: {paths:?}"
        );
    }

    /// Asked from a *linked worktree* — the configuration `just app-debug`
    /// produces and every arc build is vetted on. The old shape joined the
    /// caller's root with a relative tail, which from here resolved to a path
    /// that does not exist and degraded silently to committed rounds. Worktree
    /// dirt in the file list is what falsifies that regression.
    #[tokio::test]
    async fn test_build_arc_diff_snapshot_from_a_linked_worktree_keeps_the_dirt() {
        let (temp, worktree_abs) = init_arc_fixture_repo().await;
        let repo = temp.path().to_path_buf();
        git(&repo, &["branch", "sidecar"]);
        git(
            &repo,
            &["worktree", "add", ".tug/worktrees/sidecar", "sidecar"],
        );
        let asked_from = repo.join(".tug/worktrees/sidecar");

        let snapshot = build_arc_diff_snapshot(
            &asked_from,
            "req-arc-3".to_string(),
            "ws-key",
            &worktree_abs,
            "main",
            "tugarc/demo",
            &[],
        )
        .await;

        let paths: Vec<&str> = snapshot.files.iter().map(|f| f.path.as_str()).collect();
        assert!(paths.contains(&"round.txt"), "committed round: {paths:?}");
        assert!(
            paths.contains(&"keep.txt"),
            "worktree dirt survives a worktree-hosted caller: {paths:?}"
        );
    }

    /// A pathspec narrows the arc range to the rows that named it — the thing
    /// the fold's per-file and per-directory pop-outs rest on ([P01]). The
    /// unscoped fixture returns both `round.txt` and `keep.txt`; scoping to
    /// one of them must return exactly that one.
    #[tokio::test]
    async fn test_build_arc_diff_snapshot_scoped_to_one_path() {
        let (temp, worktree_abs) = init_arc_fixture_repo().await;
        let snapshot = build_arc_diff_snapshot(
            temp.path(),
            "req-arc-scoped".to_string(),
            "ws-key",
            &worktree_abs,
            "main",
            "tugarc/demo",
            &["keep.txt".to_string()],
        )
        .await;

        assert_eq!(snapshot.file_count, 1, "the pathspec names one file");
        let paths: Vec<&str> = snapshot.files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(
            paths,
            ["keep.txt"],
            "and it is the one asked for: {paths:?}"
        );
        assert_eq!(
            snapshot.base, "main...tugarc/demo",
            "a scoped diff is still against the whole range"
        );
    }

    // -- git log sourcing (Git History surface) --

    /// A committed repo on `main` with three commits whose subjects are, oldest
    /// to newest, `first`/`second`/`third`.
    async fn init_log_fixture_repo() -> TempDir {
        let temp = TempDir::new().unwrap();
        let repo = temp.path().to_path_buf();
        GitFixture::init(&repo);
        // The identity the log tests read back, so it is set here rather
        // than taken from the fixture.
        git(&repo, &["config", "user.name", "Test Author"]);
        git(&repo, &["config", "user.email", "test@test.com"]);
        for subject in ["first", "second", "third"] {
            fs::write(repo.join(format!("{subject}.txt")), "x\n").unwrap();
            git(&repo, &["add", "-A"]);
            git(&repo, &["commit", "-m", subject]);
        }
        temp
    }

    /// **Both arc trailer keys land in the one typed field.** `Tug-Arc:` is
    /// what this build writes; `Tug-Dash:` is what every join already on a
    /// base wears, and landed history is never rewritten — so the retired key
    /// is a read for life rather than a transition. The `%(trailers:key=…)`
    /// format string carries both, which is the only place the two are ever
    /// reconciled: by the time `parse_git_log` sees a record, git has already
    /// resolved whichever key the commit actually had into the same field.
    #[tokio::test]
    async fn test_git_log_reads_both_arc_trailer_keys() {
        let temp = TempDir::new().unwrap();
        let repo = temp.path().to_path_buf();
        GitFixture::init(&repo);
        for (file, trailer) in [
            ("legacy.txt", "Tug-Dash: tugdash/old onto main"),
            ("current.txt", "Tug-Arc: tugarc/new onto main"),
        ] {
            fs::write(repo.join(file), "x\n").unwrap();
            git(&repo, &["add", "-A"]);
            git(&repo, &["commit", "-m", &format!("subject\n\n{trailer}")]);
        }

        let snapshot = build_git_log_snapshot(&repo, "gl-t".to_string(), "ws", 0, 20, "").await;
        let values: Vec<Option<&str>> = snapshot
            .commits
            .iter()
            .map(|c| c.tug_arc.as_deref())
            .collect();
        assert_eq!(
            values,
            vec![Some("tugarc/new onto main"), Some("tugdash/old onto main"),],
            "each key reaches the field, newest commit first"
        );
        for commit in &snapshot.commits {
            assert!(
                !commit.body.contains("Tug-Arc:") && !commit.body.contains("Tug-Dash:"),
                "and neither key is left as body ink: {}",
                commit.body
            );
        }
    }

    /// Tags reach their commit, lightweight and annotated alike, and a branch
    /// or HEAD never rides in as one.
    #[tokio::test]
    async fn test_git_log_reads_tags() {
        let temp = init_log_fixture_repo().await;
        let repo = temp.path().to_path_buf();
        git(&repo, &["tag", "v1", "HEAD~2"]);
        git(&repo, &["tag", "-a", "v2", "-m", "annotated", "HEAD"]);
        git(&repo, &["tag", "also-v2", "HEAD"]);
        git(&repo, &["branch", "side", "HEAD~1"]);

        let snapshot = build_git_log_snapshot(&repo, "gl-t".to_string(), "ws", 0, 20, "").await;
        let tags: Vec<(&str, Vec<&str>)> = snapshot
            .commits
            .iter()
            .map(|c| {
                let mut t: Vec<&str> = c.tags.iter().map(String::as_str).collect();
                t.sort_unstable();
                (c.subject.as_str(), t)
            })
            .collect();
        assert_eq!(
            tags,
            vec![
                ("third", vec!["also-v2", "v2"]),
                ("second", vec![]),
                ("first", vec!["v1"]),
            ],
            "lightweight and annotated tags reach their commit; a branch never does"
        );
    }

    #[tokio::test]
    async fn test_build_git_log_snapshot_recent_commits_most_recent_first() {
        let temp = init_log_fixture_repo().await;
        let snapshot =
            build_git_log_snapshot(temp.path(), "gl-1".to_string(), "ws-key", 0, 20, "").await;

        assert!(!snapshot.no_repo);
        assert_eq!(snapshot.request_id, "gl-1");
        assert_eq!(snapshot.workspace_key, "ws-key");
        assert_eq!(snapshot.branch, "main");
        let subjects: Vec<&str> = snapshot
            .commits
            .iter()
            .map(|c| c.subject.as_str())
            .collect();
        assert_eq!(subjects, ["third", "second", "first"], "most-recent-first");

        let head = &snapshot.commits[0];
        assert_eq!(head.sha.len(), 40, "full 40-char sha on the wire");
        assert!(head.sha.chars().all(|c| c.is_ascii_hexdigit()));
        assert_eq!(head.author, "Test Author");
        // `--date=short` → fixed-width YYYY-MM-DD.
        assert_eq!(head.date.len(), 10);
        assert_eq!(head.date.as_bytes()[4], b'-');
        assert_eq!(head.date.as_bytes()[7], b'-');
    }

    #[tokio::test]
    async fn test_build_git_log_snapshot_honors_limit() {
        let temp = init_log_fixture_repo().await;
        let snapshot =
            build_git_log_snapshot(temp.path(), "gl-2".to_string(), "ws", 0, 2, "").await;
        let subjects: Vec<&str> = snapshot
            .commits
            .iter()
            .map(|c| c.subject.as_str())
            .collect();
        assert_eq!(subjects, ["third", "second"], "the newest two only");
        assert_eq!(snapshot.offset, 0);
        assert!(snapshot.has_more, "`first` is still past this page");
    }

    #[tokio::test]
    async fn test_build_git_log_snapshot_pages_by_offset() {
        let temp = init_log_fixture_repo().await;

        // Page two picks up exactly where page one stopped — no overlap, no gap.
        let page2 = build_git_log_snapshot(temp.path(), "gl-p2".to_string(), "ws", 2, 2, "").await;
        let subjects: Vec<&str> = page2.commits.iter().map(|c| c.subject.as_str()).collect();
        assert_eq!(subjects, ["first"], "the third commit back, alone");
        assert_eq!(page2.offset, 2, "the request's offset is echoed");
        assert!(!page2.has_more, "the root commit ends the walk");

        // Paging past the end is empty, not an error.
        let past = build_git_log_snapshot(temp.path(), "gl-p3".to_string(), "ws", 99, 2, "").await;
        assert!(past.commits.is_empty());
        assert!(!past.has_more);
        assert_eq!(past.offset, 99);
    }

    #[tokio::test]
    async fn test_build_git_log_snapshot_has_more_false_at_exact_boundary() {
        // A page that ends flush with the root commit has nothing after it —
        // the probe commit is what proves that, not arithmetic on the count.
        let temp = init_log_fixture_repo().await;
        let snapshot =
            build_git_log_snapshot(temp.path(), "gl-b".to_string(), "ws", 0, 3, "").await;
        assert_eq!(snapshot.commits.len(), 3);
        assert!(!snapshot.has_more);
    }

    #[tokio::test]
    async fn test_git_log_search_matches_the_subject_alone() {
        let temp = TempDir::new().unwrap();
        let repo = temp.path();
        GitFixture::init(repo);
        for message in [
            "Fix the Parser (a.b) case",
            "Add a renderer\n\nThe parser is untouched.",
            "Fix the parser (axb) case",
        ] {
            git(repo, &["commit", "--allow-empty", "-m", message]);
        }

        // Case-insensitive, and a body that mentions the word is not a match.
        let by_word = build_git_log_snapshot(repo, "s-1".to_string(), "ws", 0, 20, "parser").await;
        assert_eq!(
            subjects_of(&by_word),
            ["Fix the parser (axb) case", "Fix the Parser (a.b) case"],
            "newest first, subject matches only"
        );
        assert!(!by_word.has_more);
        assert_eq!(by_word.branch, "main");

        // A fixed string: the `.` is a dot, never "any character".
        let literal = build_git_log_snapshot(repo, "s-2".to_string(), "ws", 0, 20, " (a.b) ").await;
        assert_eq!(subjects_of(&literal), ["Fix the Parser (a.b) case"]);
    }

    #[tokio::test]
    async fn test_git_log_search_resolves_a_sha_prefix_and_leads_with_it() {
        let temp = init_log_fixture_repo().await;
        let repo = temp.path();
        let all = build_git_log_snapshot(repo, "s-all".to_string(), "ws", 0, 20, "").await;
        let first = all.commits.last().expect("the root commit");
        assert_eq!(first.subject, "first");

        // Seven characters, upper-cased: a prefix is hex, whatever its case.
        let prefix = first.sha[..7].to_ascii_uppercase();
        let found = build_git_log_snapshot(repo, "s-sha".to_string(), "ws", 0, 20, &prefix).await;
        assert_eq!(
            found.commits.len(),
            1,
            "one commit: {:?}",
            subjects_of(&found)
        );
        assert_eq!(found.commits[0].sha, first.sha);
        assert_eq!(
            found.commits[0].files,
            ["first.txt"],
            "a found commit is a whole record, changed paths included"
        );

        // A subject that happens to contain the same hex follows the commit the
        // prefix names; the prefix's own commit is not listed twice.
        let subject = format!("revert {}", &first.sha[..7]);
        git(repo, &["commit", "--allow-empty", "-m", &subject]);
        let both =
            build_git_log_snapshot(repo, "s-both".to_string(), "ws", 0, 20, &first.sha[..7]).await;
        assert_eq!(subjects_of(&both), ["first", subject.as_str()]);

        // Three hex characters are a subject fragment, not a prefix.
        let short =
            build_git_log_snapshot(repo, "s-short".to_string(), "ws", 0, 20, &first.sha[..3]).await;
        assert!(
            short
                .commits
                .iter()
                .all(|c| c.subject.contains(&first.sha[..3])),
            "no prefix resolve under four characters: {:?}",
            subjects_of(&short)
        );
    }

    #[tokio::test]
    async fn test_git_log_search_reaches_a_commit_far_past_any_page() {
        let temp = init_deep_log_repo(60);
        let repo = temp.path();

        // `commit 2` is 58 commits back; a three-row page finds it anyway.
        let deep = build_git_log_snapshot(repo, "s-deep".to_string(), "ws", 0, 3, "commit 2").await;
        assert_eq!(
            subjects_of(&deep),
            ["commit 29", "commit 28", "commit 27"],
            "the newest three of the eleven subjects containing the fragment"
        );
        assert!(deep.has_more, "eight more matches lie past this page");

        // Offset and limit page the matches, not the log.
        let last = build_git_log_snapshot(repo, "s-last".to_string(), "ws", 9, 3, "commit 2").await;
        assert_eq!(subjects_of(&last), ["commit 20", "commit 2"]);
        assert_eq!(last.offset, 9);
        assert!(!last.has_more, "the matches end here");
    }

    #[tokio::test]
    async fn test_git_log_search_with_no_match_is_empty_not_an_error() {
        let temp = init_log_fixture_repo().await;
        for query in ["nothing here says this", "deadbeef"] {
            let none =
                build_git_log_snapshot(temp.path(), "s-none".to_string(), "ws", 0, 20, query).await;
            assert!(none.commits.is_empty(), "{query}: {:?}", subjects_of(&none));
            assert!(!none.has_more);
            assert!(!none.no_repo, "an empty answer is still a repository");
            assert_eq!(none.branch, "main");
        }
    }

    #[tokio::test]
    async fn test_git_log_blank_query_is_the_unfiltered_log() {
        let temp = init_log_fixture_repo().await;
        let blank = build_git_log_snapshot(temp.path(), "s-b".to_string(), "ws", 1, 1, "  ").await;
        assert_eq!(
            subjects_of(&blank),
            ["second"],
            "offset and limit page the log"
        );
        assert!(blank.has_more);
    }

    // -- commit search over the whole history: fixtures --

    fn subjects_of(snapshot: &GitLogSnapshot) -> Vec<&str> {
        snapshot
            .commits
            .iter()
            .map(|c| c.subject.as_str())
            .collect()
    }

    /// A repo of `count` empty commits, `commit 1` oldest, so a search can be
    /// asked for a commit far deeper than any page a client would hold.
    fn init_deep_log_repo(count: usize) -> TempDir {
        let temp = TempDir::new().unwrap();
        GitFixture::init(temp.path());
        for n in 1..=count {
            let subject = format!("commit {n}");
            git(temp.path(), &["commit", "--allow-empty", "-m", &subject]);
        }
        temp
    }

    #[tokio::test]
    async fn test_build_git_log_snapshot_carries_changed_paths() {
        let temp = TempDir::new().unwrap();
        let repo = temp.path().to_path_buf();
        GitFixture::init(&repo);

        fs::write(repo.join("alpha.txt"), "a\n").unwrap();
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-m", "add alpha"]);

        fs::create_dir(repo.join("src")).unwrap();
        fs::write(repo.join("src/beta.rs"), "b\n").unwrap();
        fs::write(repo.join("alpha.txt"), "a2\n").unwrap();
        git(&repo, &["add", "-A"]);
        // A multi-line body sits between the record and its path list — the
        // parser must not read its lines as paths.
        git(
            &repo,
            &["commit", "-m", "add beta", "-m", "with a body\nover lines"],
        );

        git(&repo, &["commit", "--allow-empty", "-m", "nothing"]);

        let snapshot = build_git_log_snapshot(&repo, "gl-f".to_string(), "ws", 0, 20, "").await;
        let by_subject: Vec<(&str, Vec<&str>)> = snapshot
            .commits
            .iter()
            .map(|c| {
                (
                    c.subject.as_str(),
                    c.files.iter().map(String::as_str).collect(),
                )
            })
            .collect();
        assert_eq!(
            by_subject,
            [
                ("nothing", vec![]),
                ("add beta", vec!["alpha.txt", "src/beta.rs"]),
                ("add alpha", vec!["alpha.txt"]),
            ],
        );
        assert_eq!(
            snapshot.commits[1].body, "with a body\nover lines",
            "the body survives the path stream intact"
        );
    }

    #[tokio::test]
    async fn test_build_git_log_snapshot_empty_repo_is_not_no_repo() {
        // Fresh `git init` (unborn HEAD): a real repo with no commits.
        let temp = TempDir::new().unwrap();
        git(temp.path(), &["init", "-b", "trunk"]);
        let snapshot =
            build_git_log_snapshot(temp.path(), "gl-3".to_string(), "ws", 0, 20, "").await;
        assert!(
            !snapshot.no_repo,
            "an initialized repo is not flagged no_repo"
        );
        assert!(snapshot.commits.is_empty(), "no commits yet");
        assert_eq!(
            snapshot.branch, "trunk",
            "unborn branch name still resolves"
        );
    }

    #[tokio::test]
    async fn test_build_git_log_snapshot_non_repo_flags_no_repo() {
        let temp = TempDir::new().unwrap();
        let snapshot =
            build_git_log_snapshot(temp.path(), "gl-4".to_string(), "ws", 0, 20, "").await;
        assert!(snapshot.no_repo);
        assert!(snapshot.commits.is_empty());
        assert_eq!(snapshot.branch, "");
        assert!(!snapshot.has_more, "a non-repo has nothing more to page");
    }

    #[tokio::test]
    async fn test_build_git_log_snapshot_detached_head() {
        let temp = init_log_fixture_repo().await;
        let repo = temp.path();
        let head = run_git_line(repo, &["rev-parse", "HEAD"]).await.unwrap();
        git(repo, &["checkout", &head]);
        let snapshot = build_git_log_snapshot(repo, "gl-5".to_string(), "ws", 0, 20, "").await;
        assert_eq!(snapshot.branch, "(detached)");
        assert_eq!(
            snapshot.commits.len(),
            3,
            "commits still resolve when detached"
        );
    }

    #[tokio::test]
    async fn test_build_git_log_snapshot_unicode_author_and_empty_subject() {
        let temp = TempDir::new().unwrap();
        let repo = temp.path().to_path_buf();
        GitFixture::init(&repo);
        // A unicode author name and an empty subject must parse without a
        // column shift (the `%x1f` separator keeps fields aligned).
        fs::write(repo.join("a.txt"), "x\n").unwrap();
        git(&repo, &["add", "-A"]);
        git(
            &repo,
            &[
                "-c",
                "user.name=Ünïcode Nàme",
                "commit",
                "--allow-empty-message",
                "-m",
                "",
            ],
        );

        let snapshot = build_git_log_snapshot(&repo, "gl-6".to_string(), "ws", 0, 20, "").await;
        assert_eq!(snapshot.commits.len(), 1);
        assert_eq!(snapshot.commits[0].author, "Ünïcode Nàme");
        assert_eq!(snapshot.commits[0].subject, "", "empty subject stays empty");
        assert_eq!(snapshot.commits[0].sha.len(), 40);
    }

    /// The id-agreement contract, crossing the boundary it protects: the ids
    /// the wire serves to the deck's checkboxes must equal, element for
    /// element, the ids the landing engine computes when it filters the patch.
    ///
    /// The two run git through different process libraries against different
    /// bases, so nothing but this test says they agree. Both spellings carry
    /// `HUNK_DIFF_FLAGS`; that is what makes the equality hold.
    /// A repo whose `wide.txt` is dirty in two regions far enough apart that
    /// git emits two hunks — edits ~60 lines apart, since git merges hunks
    /// whose gap is within twice the context width.
    async fn init_two_hunk_repo() -> TempDir {
        let temp = TempDir::new().unwrap();
        let repo = temp.path().to_path_buf();
        GitFixture::init(&repo);

        let base: String = (1..=120).map(|n| format!("line {n}\n")).collect();
        fs::write(repo.join("wide.txt"), &base).unwrap();
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-m", "init"]);

        let dirty: String = (1..=120)
            .map(|n| match n {
                20 | 90 => format!("line {n} CHANGED\n"),
                _ => format!("line {n}\n"),
            })
            .collect();
        fs::write(repo.join("wide.txt"), &dirty).unwrap();
        temp
    }

    /// The `/diff` sheet names a hostile file by its real bytes.
    ///
    /// A patch has no `-z` spelling: `diff --git a/… b/…` and `+++ b/…` are
    /// display form and always were, so this is the one reader that cannot be
    /// fixed by changing a flag. The names come from the `--numstat` listing
    /// beside the patch instead, joined by position.
    ///
    /// Asserted on disk existence rather than on a spelling, for the same
    /// reason the attribution snapshot is: a path in the sheet that is not a
    /// file is the failure, whatever escape produced it. The decomposed name
    /// is matched through `canonicalize`, since git reports it NFC.
    #[tokio::test]
    async fn the_diff_sheet_names_a_hostile_file_by_its_real_bytes() {
        let dir = TempDir::new().unwrap();
        let root = dir.path();
        tugcore::hostile_repo::seed_hostile_repo(root).expect("seed");
        tugcore::hostile_repo::commit_hostile_files(root, "the roster").expect("commit");
        // Every hostile file now dirty, so each one gets a patch chunk.
        for name in tugcore::hostile_repo::HOSTILE_NAMES {
            fs::write(root.join(name.path), "edited\n").expect("edit");
        }

        let snapshot = build_git_diff_snapshot(root, "r1".to_string(), "ws", &[]).await;
        assert!(!snapshot.no_repo);
        assert_eq!(
            snapshot.files.len(),
            tugcore::hostile_repo::HOSTILE_NAMES.len(),
            "one chunk per hostile file"
        );
        for file in &snapshot.files {
            assert!(
                root.join(&file.path).exists(),
                "the sheet names {:?}, which is not a file",
                file.path
            );
        }
        let named: Vec<std::path::PathBuf> = snapshot
            .files
            .iter()
            .map(|f| {
                let abs = root.join(&f.path);
                std::fs::canonicalize(&abs).unwrap_or(abs)
            })
            .collect();
        for name in tugcore::hostile_repo::HOSTILE_NAMES {
            let abs = root.join(name.path);
            let want = std::fs::canonicalize(&abs).unwrap_or(abs);
            assert!(
                named.contains(&want),
                "{} ({}) is missing from the diff sheet",
                name.label,
                name.why
            );
        }
    }

    /// Assert the two readers produce the same ids for `wide.txt`.
    async fn assert_hunk_ids_agree(repo: &Path) {
        let (wire, listed) = fetch_git_diff_with_untracked(repo, &[])
            .await
            .expect("wire diff");
        let wire_file = parse_git_diff(&wire, &listed)
            .into_iter()
            .find(|f| f.path == "wide.txt")
            .expect("the dirty file is on the wire");
        let engine_ids: Vec<String> = tugchanges_core::file_hunks(repo, "wide.txt")
            .expect("engine hunks")
            .into_iter()
            .map(|h| h.id)
            .collect();

        assert_eq!(engine_ids.len(), 2, "two well-separated edits, two hunks");
        assert_eq!(
            wire_file.hunks, engine_ids,
            "the wire's ids and the engine's ids are one contract"
        );
    }

    #[tokio::test]
    async fn hunk_ids_agree_across_the_wire_and_engine_boundary() {
        let temp = init_two_hunk_repo().await;
        assert_hunk_ids_agree(temp.path()).await;
    }

    /// The same agreement under a configured external diff driver — the
    /// condition `--no-ext-diff` exists for. A driver emits text that is not a
    /// unified diff at all, so a reader missing the flag produces no ids
    /// rather than different ones.
    #[cfg(unix)]
    #[tokio::test]
    async fn hunk_ids_agree_under_an_external_diff_driver() {
        use std::os::unix::fs::PermissionsExt;

        let temp = init_two_hunk_repo().await;
        let repo = temp.path().to_path_buf();
        let driver = repo.join("noisy-diff.sh");
        fs::write(&driver, "#!/bin/sh\necho 'not a unified diff at all'\n").unwrap();
        fs::set_permissions(&driver, fs::Permissions::from_mode(0o755)).unwrap();
        git(
            &repo,
            &["config", "diff.external", driver.to_str().unwrap()],
        );

        assert_hunk_ids_agree(&repo).await;
    }
}
