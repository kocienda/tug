//! Data types for filesystem and git feeds
//!
//! This module provides the core data structures for snapshot feeds,
//! serialized as JSON payloads in WebSocket frames.

use serde::{Deserialize, Serialize};

/// Filesystem event types
///
/// Represents changes detected by the filesystem watcher.
/// Serialized with serde's `tag` attribute to produce tagged JSON
/// format: `{"kind": "Created", "path": "..."}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind")]
pub enum FsEvent {
    /// File or directory was created
    Created {
        /// Relative path from the watched directory
        path: String,
    },
    /// File or directory was modified
    Modified {
        /// Relative path from the watched directory
        path: String,
    },
    /// File or directory was removed
    Removed {
        /// Relative path from the watched directory
        path: String,
    },
    /// File or directory was renamed
    Renamed {
        /// Original path before rename
        from: String,
        /// New path after rename
        to: String,
    },
}

/// Git repository status snapshot
///
/// Represents the current state of a git repository, including branch info,
/// tracking status, and working tree changes. Serialized as JSON with
/// snake_case field names to match git porcelain output conventions.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct GitStatus {
    /// Current branch name, or "(detached)" if HEAD is detached
    pub branch: String,
    /// Number of commits ahead of upstream
    pub ahead: u32,
    /// Number of commits behind upstream
    pub behind: u32,
    /// Files staged for commit
    pub staged: Vec<FileStatus>,
    /// Files with unstaged changes
    pub unstaged: Vec<FileStatus>,
    /// Untracked files
    pub untracked: Vec<String>,
    /// SHA of HEAD commit
    pub head_sha: String,
    /// Subject line of HEAD commit
    pub head_message: String,
}

/// File status entry for git staging area
///
/// Represents a single file's status in the git working tree or index.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct FileStatus {
    /// Relative path from repository root
    pub path: String,
    /// Git status code (M=modified, A=added, D=deleted, R=renamed, etc.)
    pub status: String,
}

/// How a file changed, relative to `HEAD`, in a `git diff` payload.
///
/// Serialized lowercase (`"added"`, `"modified"`, `"deleted"`, `"renamed"`)
/// so the tugdeck `/diff` accordion can label each file's trigger directly.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GitDiffFileStatus {
    /// New file (`new file mode` in the diff header).
    Added,
    /// Content (or mode) changed in place.
    Modified,
    /// File removed (`deleted file mode`).
    Deleted,
    /// Tracked-path rename (`rename from` / `rename to`), possibly with edits.
    Renamed,
}

/// One changed file within a `git diff HEAD` payload.
///
/// `unified` is that file's complete unified-diff chunk, verbatim from git
/// (the `diff --git` / `index` preamble through the last hunk line). The
/// tugdeck client feeds it straight to `DiffBlock` as `{source:"unified"}` —
/// the parser skips every line before the first `@@`, so the preamble is
/// harmless and the chunk stays the faithful single-file diff.
///
/// `added` / `removed` count the `+` / `-` body lines (not the `+++` / `---`
/// headers); for a binary file both are `0` and `binary` is `true`.
///
/// `hunks` carries the content-hash id of each hunk of `unified`, in hunk
/// order, so a client can key a per-hunk control without deriving identity
/// itself — the ids are computed in Rust only. It is empty for files no hunk
/// election can address (binary files, and created files, whose diff is
/// synthesized rather than parsed from the index).
///
/// `too_large` marks a file whose `unified` was left out, and is empty, because
/// the reply had no room for it. Everything else about the file still holds,
/// its counts and its hunk ids included: a landing may already be narrowed to
/// some of its hunks, and the client has to be able to say so.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct GitDiffFile {
    /// Path relative to the repo root (the rename *destination* when renamed).
    pub path: String,
    /// Original path for a rename; `None` otherwise.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub old_path: Option<String>,
    /// How the file changed.
    pub status: GitDiffFileStatus,
    /// Count of added (`+`) body lines.
    pub added: u32,
    /// Count of removed (`-`) body lines.
    pub removed: u32,
    /// True when git reported a binary file (no textual hunks).
    pub binary: bool,
    /// The file's complete unified-diff chunk, verbatim from git.
    pub unified: String,
    /// Content-hash id per hunk of `unified`, in hunk order.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hunks: Vec<String>,
    /// True when `unified` was left out to keep the reply small enough to send.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub too_large: bool,
}

/// A single-shot `git diff HEAD` payload, delivered on the GIT_DIFF feed
/// (0x21) in response to a GIT_DIFF_QUERY (0x22).
///
/// `request_id` echoes the query's correlation id and `workspace_key`
/// identifies the project dir the diff was computed in (the dir behind the
/// Z4B GIT-status chip), so the client can match the response to the card
/// that asked. `base` is the ref the working tree was compared against
/// (`"HEAD"`). The `total_*` / `file_count` summary mirrors Claude Code's
/// "N files changed +X −Y" header and equals the sum across `files`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct GitDiffSnapshot {
    /// Correlation id echoed from the request.
    pub request_id: String,
    /// Canonical key of the workspace the diff was computed in.
    pub workspace_key: String,
    /// The ref the working tree was diffed against (currently `"HEAD"`).
    pub base: String,
    /// True when the project dir is **not** inside a git working tree — so the
    /// client can say "not a git repository" rather than misreport a clean
    /// tree. `files` is empty in that case.
    #[serde(default)]
    pub no_repo: bool,
    /// Number of changed files (`files.len()`).
    pub file_count: u32,
    /// Total added lines across all files.
    pub total_added: u32,
    /// Total removed lines across all files.
    pub total_removed: u32,
    /// One entry per changed file, in git's output order.
    pub files: Vec<GitDiffFile>,
}

/// A single commit in a [`GitLogSnapshot`]. The wire carries structured fields
/// so the client can format them and later hang per-commit affordances off the
/// full `sha` without a wire change.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct GitLogCommit {
    /// Full 40-char commit hash. Clients shorten for display.
    pub sha: String,
    /// The commit subject line (`%s`).
    pub subject: String,
    /// The commit message body (`%b`) — everything after the subject, verbatim,
    /// with trailing whitespace trimmed. Empty for a subject-only commit. A
    /// History row reveals it on expand.
    #[serde(default)]
    pub body: String,
    /// Author name (`%an`) — the compact identity shown on the collapsed row.
    pub author: String,
    /// Author date, `--date=short` (`YYYY-MM-DD`) — the compact date on the row.
    pub date: String,
    /// Committer name (`%cn`) — the full identity a History row reveals on
    /// expand (usually equal to `author`; differs for a rebase / cherry-pick).
    #[serde(default)]
    pub committer: String,
    /// Committer email (`%ce`) — shown beside the committer name on expand.
    #[serde(default)]
    pub committer_email: String,
    /// Committer date, strict ISO 8601 (`%cI`) — the complete timestamp the
    /// expanded row formats for display. Independent of the `--date` flag.
    #[serde(default)]
    pub committer_date: String,
    /// The `Tug-Dash:` trailer value (`tugarc/<name> onto <base>`) when the
    /// commit landed as an arc join — the History join badge ([P09]).
    ///
    /// The trailer's own key is a **read for life**: every commit already on
    /// a base spells it `Tug-Dash:`, and history is never rewritten. Only the
    /// field carrying it moved.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tug_arc: Option<String>,
    /// The `Tug-Session:` trailer value — the human citation, raw ([P10],
    /// Spec S03). New-form commits carry `<tag> (<shortid8>)`; legacy commits
    /// carry `<display> (<full-uuid>)`, and both must parse, since legacy
    /// commits live in history forever.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tug_session: Option<String>,
    /// The `Tug-Session-Id:` trailer value — the full tug session uuid, the
    /// exact ledger join. Machine-only; never displayed. Absent on every
    /// legacy commit, which resolve through the parenthesized token in
    /// `tug_session` instead.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tug_session_id: Option<String>,
    /// The tags pointing at this commit (`%D` under `--decorate-refs=refs/tags/`),
    /// bare names without the `refs/tags/` prefix, in git's decoration order.
    /// An annotated tag is named at the commit it peels to. Empty for an
    /// untagged commit, and absent from the wire then.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    /// The commit's changed paths (`--name-only`), repo-relative. Paths ONLY —
    /// the per-file statuses and line counts stay on the `GIT_COMMIT_FILES`
    /// route the expanded row asks for. They ride the log so the History
    /// filter can match a commit by the files it touched without a fan-out of
    /// one request per row. Empty for a merge commit (`--name-only` states no
    /// files for one) and for an empty commit.
    #[serde(default)]
    pub files: Vec<String>,
}

/// A HEAD-moved signal, broadcast on the GIT_HEAD feed (0x27) whenever a
/// workspace's HEAD changes (a commit, checkout, reset, merge, rebase — from
/// any source, detected by watching the git dir). It carries no log payload:
/// a git-log consumer scoped to `workspace_key` re-requests the log on receipt.
/// `head` is the new HEAD sha (or `""` for an unborn/`no_repo` state) so a
/// consumer can dedup redundant signals.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct GitHeadSignal {
    /// Canonical key of the workspace whose HEAD moved.
    pub workspace_key: String,
    /// The new HEAD sha, or `""` when unborn / not a repo.
    pub head: String,
}

/// A single-shot recent-commits payload, delivered on the GIT_LOG feed (0x25)
/// in response to a GIT_LOG_QUERY (0x26).
///
/// `request_id` echoes the query's correlation id and `workspace_key`
/// identifies the project dir the log was read in, so the client can match the
/// broadcast response to the request that asked. `branch` is the current
/// branch (`git branch --show-current`), `"(detached)"` when detached, and
/// `""` when `no_repo`. `commits` is most-recent-first, capped at the request's
/// `limit`.
///
/// The log is paged: `offset` echoes how many commits the request skipped and
/// `has_more` says whether the walk continued past this page, which is what a
/// load-on-scroll client needs to decide whether to ask for another one.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct GitLogSnapshot {
    /// Correlation id echoed from the request.
    pub request_id: String,
    /// Canonical key of the workspace the log was read in.
    pub workspace_key: String,
    /// Current branch (`git branch --show-current`), `"(detached)"` when
    /// detached, `""` when `no_repo`.
    pub branch: String,
    /// True when the project dir is **not** inside a git working tree — so the
    /// client can say "not a git repository". `commits` is empty in that case.
    #[serde(default)]
    pub no_repo: bool,
    /// How many commits this page skipped, echoed from the request. `0` is the
    /// first page; a client appends any higher offset to what it already holds
    /// rather than replacing it.
    #[serde(default)]
    pub offset: u32,
    /// True when at least one commit exists past this page — the walk was cut
    /// by `limit`, not by the end of history. `false` means the client has
    /// reached the root commit and must stop asking.
    #[serde(default)]
    pub has_more: bool,
    /// Most-recent-first commits, at most the request's `limit`.
    pub commits: Vec<GitLogCommit>,
}

/// One changed file in a [`GitCommitFilesSnapshot`] — a commit's name-status
/// entry joined with its numstat counts. `status` ∈
/// `created|modified|deleted|renamed`; `added`/`removed` are `0` for a binary
/// file. Mirrors the `/commit` receipt's frozen file record so the History
/// row's expanded list reuses the same client component.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct GitCommitFile {
    /// Path relative to the repo root (the rename destination when renamed).
    pub path: String,
    /// Name-status word: `created` | `modified` | `deleted` | `renamed`.
    pub status: String,
    /// Added (`+`) line count; `0` for a binary file.
    pub added: u32,
    /// Removed (`−`) line count; `0` for a binary file.
    pub removed: u32,
}

/// A single-shot changed-files payload for one commit, delivered on the
/// GIT_COMMIT_FILES feed (0x28) in response to a GIT_COMMIT_FILES_QUERY (0x29).
///
/// `request_id` echoes the query's correlation id; `sha` is the commit the
/// files belong to; `workspace_key` identifies the project dir the query named.
/// A sha that names no commit (rebase, gc) or a non-git dir yields an empty
/// `full_sha` and empty `files`; a commit that changed no files has only the
/// latter. A query may ask for the machine's other projects to be searched
/// when its own holds no such commit, and `root` says where the answer is from.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct GitCommitFilesSnapshot {
    /// Correlation id echoed from the request.
    pub request_id: String,
    /// Canonical key of the workspace the query named.
    pub workspace_key: String,
    /// The commit sha whose files these are, spelled as the query spelled it.
    pub sha: String,
    /// The commit's full sha. Empty when `sha` names no commit, which is how a
    /// reader tells that from a commit that changed no files.
    #[serde(default)]
    pub full_sha: String,
    /// The directory the commit was read in: the query's own project, in the
    /// spelling it used, or the checkout of another project the search found it
    /// in. Empty when there is no commit.
    #[serde(default)]
    pub root: String,
    /// True when the project dir is **not** inside a git working tree.
    /// False whenever there is a commit to show, wherever it was found.
    #[serde(default)]
    pub no_repo: bool,
    /// The commit's subject line (`%s`). Empty when the sha resolves to
    /// nothing, and on payloads written before the field existed — a reader
    /// shows what it has rather than asserting an empty commit message.
    #[serde(default)]
    pub subject: String,
    /// The commit message body (`%b`) — everything after the subject, verbatim,
    /// with trailing whitespace trimmed. Empty for a subject-only commit, and
    /// on payloads written before the field existed.
    #[serde(default)]
    pub body: String,
    /// Author name (`%an`), for the same reason and with the same default.
    #[serde(default)]
    pub author: String,
    /// Author email (`%ae`) — shown beside the author name on the record's
    /// attribution line. Same default, same reason.
    #[serde(default)]
    pub author_email: String,
    /// Author date, `--date=short` (`YYYY-MM-DD`).
    #[serde(default)]
    pub date: String,
    /// Author date, strict ISO 8601 (`%aI`) — the complete timestamp a reader
    /// formats for display, carrying the time `date` drops. Independent of the
    /// `--date` flag.
    #[serde(default)]
    pub author_date: String,
    /// One entry per changed file, in git's output order.
    pub files: Vec<GitCommitFile>,
}

/// One file inside a changeset entry on the CHANGESET feed (0x23).
///
/// `git_status` is the porcelain-v2 XY pair for working-tree files, or the
/// name-status letter for an arc's `base..branch` files. `op` / `origin`
/// carry the attribution provenance recorded in `file_events`; `shared`
/// marks files owned by more than one changeset (per-file contention, the
/// only cross-session signal) — excluded from the card's default commit
/// selection.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ChangesetFile {
    /// Path relative to the repository root.
    pub path: String,
    /// Porcelain-v2 XY status (working tree) or name-status letter (arc).
    pub git_status: String,
    /// Attribution operation: write | edit | notebook | created | modified |
    /// deleted | renamed.
    pub op: String,
    /// Attribution origin: exact | bash | turn | replay | arc.
    pub origin: String,
    /// True when more than one changeset owns this file **and** their claimed
    /// regions overlap ([P12]). Two sessions editing disjoint parts of one
    /// file are co-owners without contending.
    pub shared: bool,
    /// Epoch milliseconds of the most recent attribution event for this file.
    pub last_touched: i64,
    /// The hunks this owner's evidence places it in, by [P06] id. Absent
    /// (empty) means file-level: either nobody else owns the path, or this
    /// owner's evidence cannot say where it wrote and claims the file whole.
    /// Additive — an older deck ignores it and behaves exactly as before.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub own_hunks: Vec<String>,
    /// The hunks another owner claims too — where the contention actually is.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub contested_hunks: Vec<String>,
    /// Who else is claiming this file, when `shared` ([P06]). The badge
    /// carries its own evidence: naming the co-owner turns an inexplicable
    /// SHARED into a recognizable one, and a row whose co-owners are all
    /// closed is one the user can release. Absent on non-shared files and
    /// from pre-plan servers — an older deck ignores it.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub shared_with: Vec<SharedOwner>,
    /// Lines added over the arc's `base...branch` range. Only an arc row
    /// carries it — a working-tree row has no committed range to count — and
    /// a binary file carries none. Additive: an older deck ignores it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub added: Option<u32>,
    /// Lines deleted, on the same terms.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deleted: Option<u32>,
}

/// One row of an arc's plan ledger — the step list a surface can render.
///
/// The counters beside it (`step_current` / `step_total`) say *where* a run
/// is; this says *what the walk is*. It is projected from the same parse
/// `review` comes from, so an arc's fraction and its step list are one reading
/// of one document rather than two readings that can disagree.
///
/// Deliberately two fields. The ledger row also carries an anchor and a commit
/// cell, and both belong to the Changes shade rather than to a placard — a
/// list that renders a title and a state needs a title and a state.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ArcStep {
    /// The step's title, as the ledger table spells it.
    pub title: String,
    /// The status cell, lowercased: `pending` | `in progress` | `done`.
    pub status: String,
}

/// An arc's current generation in time, as its log recorded it — what the
/// TIME popup places a card's turns inside to say what each stage and step
/// cost. Every instant is epoch milliseconds, so no face parses a date.
///
/// Windows only: how much of a window was work is the turns' to say, and the
/// deck reads those.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
pub struct ArcTimeline {
    /// Stage rotations, in log order.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub stages: Vec<ArcTimelineStage>,
    /// Steps the log has seen, in step order.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub steps: Vec<ArcTimelineStep>,
    /// Compactions, stops and resumes, in log order.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub marks: Vec<ArcTimelineMark>,
    /// The declared run's final step.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_through: Option<u32>,
    /// When the arc reached `arc-done`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub done_at_ms: Option<u64>,
    /// What an audit in this project typically takes: the median of the most
    /// recent finished ones across every arc the log remembers. Absent when
    /// it remembers none, which is when a face projects no audit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub typical_audit_ms: Option<u64>,
    /// What the project's arc log says about how its arcs run — the same for
    /// every arc, carried on each as the typical audit is. Absent when the log
    /// has taught nothing yet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub history: Option<ArcTimelineHistory>,
}

/// The project's pace, learned from its arc log. Every part is optional: a
/// part is sent only once the log holds enough to learn it from.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
pub struct ArcTimelineHistory {
    /// The mean of the most recent step windows, wall time.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mean_step_ms: Option<u64>,
    /// How much of a step is typically left once it has run `at` of its arc's
    /// median steps, ascending `at`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub left_curve: Vec<ArcTimelineCurvePoint>,
    /// The 10th and 90th percentiles of actual over projected, per steps-done
    /// bucket (0, 1, 2 for 2–3, 4 for 4+).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub spread: Vec<ArcTimelineSpreadBand>,
    /// `ln(audit_ms) = a + b · ln(implement_ms)`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub audit_fit: Option<ArcTimelineAuditFit>,
}

/// One point of the time-left curve, in units of an arc's median step.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Default)]
pub struct ArcTimelineCurvePoint {
    pub at: f64,
    pub left: f64,
}

/// One steps-done bucket's band of actual over projected.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Default)]
pub struct ArcTimelineSpreadBand {
    pub done: u32,
    pub lo: f64,
    pub hi: f64,
}

/// The audit's length against the implement time before it, fitted over `n`
/// finished arcs.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Default)]
pub struct ArcTimelineAuditFit {
    pub a: f64,
    pub b: f64,
    pub n: u32,
}

/// One stage rotation.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ArcTimelineStage {
    /// `devise` | `review` | `implement` | `audit`.
    pub stage: String,
    pub at_ms: u64,
    /// Absent for the account default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
}

/// One step, as far as the log has seen it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ArcTimelineStep {
    pub n: u32,
    pub total: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// Each open → close; a reopened step has more than one, and an open
    /// step's last span has no end.
    pub spans: Vec<ArcTimelineSpan>,
    /// `done` | `withdrawn` | `reset`; absent while the step is open.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end: Option<String>,
    /// The round a `step-done` named.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commit: Option<String>,
}

/// One open → close of a step.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ArcTimelineSpan {
    pub start_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end_ms: Option<u64>,
}

/// A moment the wheel acted on the arc without opening or closing a step.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ArcTimelineMark {
    /// `compact` | `stop` | `resume`.
    pub kind: String,
    pub at_ms: u64,
    /// The log line's note verbatim.
    pub note: String,
}

/// One co-owner named on a shared file's badge.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SharedOwner {
    /// The co-owning session's id.
    pub id: String,
    /// Its display name, the same one its own changeset entry carries.
    pub name: String,
    /// Whether that session is still running. All-dead co-owners are what
    /// make the row releasable by hand.
    pub live: bool,
}

/// A file the attribution engine has no owner for (hand edits, detached
/// background writes). Rendered in the card's unattributed section.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct UnattributedFile {
    /// Path relative to the repository root.
    pub path: String,
    /// Porcelain-v2 XY status pair.
    pub git_status: String,
    /// Sessions whose live bracket rows saw the path change ([P13]) —
    /// correlation-only holders compose used to strip silently. A hint for
    /// the disposition decision, never an attribution: the file stays
    /// unattributed and default-unselected.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hinted_by: Vec<String>,
}

/// A file no card surfaces: every owner of it is either non-live ("dead") or
/// rooted on another repo. A closed session keeps its proof rows ([D120]), so
/// its dirty files stay attributed, and a Session card reads only the
/// changeset of the repo it is rooted on, so a session rooted elsewhere never
/// shows the files it changed here — live or not, these files are invisible.
/// The orphaned bucket lifts them out so a session here can reclaim them; a
/// proof row a live same-repo session still holds keeps the file in that
/// session's entry instead.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct OrphanedFile {
    /// Path relative to the repository root.
    pub path: String,
    /// Porcelain-v2 XY status pair.
    pub git_status: String,
    /// Attribution operation carried over from the dead owner's proof row.
    pub op: String,
    /// Attribution origin carried over from the dead owner's proof row.
    pub origin: String,
    /// The session that last proof-owned this file (its display name), shown
    /// so the reclaim names who changed it.
    pub prior_owner_name: String,
    /// That session's tug id — the row a claim severs so the originator
    /// can't silently re-own the file on re-open.
    pub prior_owner_id: String,
    /// Epoch milliseconds of the most recent attribution event for this file.
    pub last_touched: i64,
    /// Why no card surfaces the file: its owner closed, or is rooted on
    /// another repo.
    #[serde(default)]
    pub reason: OrphanReason,
    /// The repo root the prior owner is rooted on, present when `reason` is
    /// `elsewhere` — the project the row names beside the owner.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prior_owner_project: Option<String>,
    /// Whether the prior owner is live. Server-side only and never on the
    /// wire: a live owner rooted elsewhere may still be working the file, so
    /// the join's holder attribution names it as it names any live session.
    #[serde(skip)]
    pub prior_owner_live: bool,
}

/// Why an [`OrphanedFile`] is surfaced by no card.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum OrphanReason {
    /// Every owner is a non-live session rooted on this repo.
    #[default]
    Closed,
    /// The owner is rooted on another repo, so its card composes that repo's
    /// changeset and never this one — whether or not it is live.
    Elsewhere,
}

/// The maintained commit-message draft for a changeset entry (Spec S10), the
/// artifact the draft engine keeps current so Commit is one click. Rides the
/// aggregate snapshot when present; absent while an entry has no draft yet.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ChangesetDraft {
    /// Hash of the entry's scoped content the draft was generated for
    /// (Spec S11) — lets the client tell a fresh draft from a stale one.
    pub fingerprint: String,
    /// The maintained commit message (subject + terse bullets); its body
    /// doubles as the summary.
    pub message: String,
    /// Epoch milliseconds of the last regeneration.
    pub updated_at: i64,
    /// True once a human has touched the message — an edited draft is never
    /// machine-clobbered.
    #[serde(default)]
    pub edited: bool,
    /// The persisted selection, carried verbatim.
    ///
    /// The column is free-form and the client is its only interpreter: the
    /// deck writes path-level `include`/`exclude` lists and per-file hunk
    /// elections into the same object, and reads the shape back through its
    /// own validator. Rust must **not** narrow this to a struct — serde drops
    /// unknown fields, so a typed projection silently deletes any key the
    /// struct does not name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub selection: Option<serde_json::Value>,
}

/// One owner's slice of the workspace's dirty state on the CHANGESET feed.
///
/// Internally tagged on `kind` (`"session"` | `"arc"`) so the client can
/// discriminate without a separate field check.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
// `Arc` carries more fields than `Session`, so the variants differ in size.
// Boxing would put the wire shape behind an indirection for a type that is
// built once per owner per snapshot and immediately serialized.
#[allow(clippy::large_enum_variant)]
pub enum ChangesetEntry {
    /// Files attributed to one Claude session's `file_events` rows.
    Session {
        /// The tug session id that owns these files — the owning **line's**
        /// current seat segment when the ledger knows the line, else the raw
        /// id the rows were written under.
        owner_id: String,
        /// The line of work this owner is ([P01]), when the ledger knows
        /// one. The stable key across id rotations: a client matching an
        /// entry to a card should match by line first and fall back to
        /// `owner_id`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        line_id: Option<String>,
        /// Session display name (`name` when user-set, else the id hash).
        display_name: String,
        /// True when the session has a live relay right now.
        live: bool,
        /// The session's attributed dirty files.
        files: Vec<ChangesetFile>,
        /// The maintained commit-message draft, when one exists (Spec S10).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        draft: Option<ChangesetDraft>,
    },
    /// An arc worktree branch (`refs/heads/tugarc/…`) and its accumulated
    /// `base..branch` changes.
    Arc {
        /// The arc's **owner key** ([P01]) and its identity:
        /// `tugarc/<name>#<tugid>`, or the bare branch ref for an arc created
        /// before ids existed. Draft rows, session binding rows, and the deck's
        /// `(workspace_key, owner_kind, owner_id)` draft-overlay key are all
        /// this string, so entry, row, and overlay agree by construction.
        ///
        /// **Opaque — never a git ref.** Display uses `display_name`; anything
        /// that needs a ref reads `branch` ([P09]).
        owner_id: String,
        /// The arc's short name (branch name without the `tugarc/` prefix).
        display_name: String,
        /// The git ref (`tugarc/<name>`) — the one field a consumer may hand
        /// to git ([P09]). Optional for wire compatibility with older senders;
        /// absent means fall back to `tugarc/<display_name>`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        branch: Option<String>,
        /// The arc's *recorded* kind ([B01]): `"plain"` | `"planned"`. Absent
        /// means the arc log never said — a pre-kind arc, or an older sender —
        /// and never means plain. Nothing on this side derives it from what
        /// documents happen to be on disk.
        ///
        /// **`arc_kind`, not `kind`** ([F07]): this enum is internally tagged
        /// on `kind`, which carries the `"session"` / `"arc"` discriminant.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        arc_kind: Option<String>,
        /// Derived lifecycle stage ([P06]): `created` | `working` |
        /// `draft-ready` | `landing`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        stage: Option<String>,
        /// The live session mated to this arc ([P08]) — this instance's view
        /// ([Q02]). Absent is how *unbound* reads, and there is at most one:
        /// one arc, one card.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        bound_session: Option<String>,
        /// The bound card's callsign, beside its session id, so a sentence
        /// about where the arc is working can name the card a person reads
        /// on screen — "re-auditing on `odd-kiln`" — without a second lookup.
        /// Absent exactly when `bound_session` is, or when the ledger has not
        /// named the line yet.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        bound_callsign: Option<String>,
        /// Whether any session holding this arc is still working — mid-turn,
        /// or waiting on a background job it launched (a test sweep, an agent).
        ///
        /// Beside `stage`, never folded into it. `stage` says what the arc's
        /// own git and ledger facts make of it, and an arc whose last step is
        /// committed on a clean worktree genuinely reads `ready` by those
        /// facts. This says whether the person who built it has stopped: a turn
        /// ends when the model stops speaking, and the tests it backgrounded
        /// are still deciding whether the work is any good. Every surface that
        /// offers a join holds it shut while this is true, so an arc is never
        /// presented for landing before it is finished.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        holders_busy: bool,
        /// Declared step counters, from the latest step declaration ([P06]).
        /// Plan-absolute: the step's number in the plan, and how many rows the
        /// plan holds. The ring draws its segments from this pair.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        step_current: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        step_total: Option<u32>,
        /// How far through the *declared run* — position within the selection
        /// somebody asked for, and that selection's length. This is the pair
        /// the numerals show; a run of steps 5–7 reads `2/3` here while
        /// `step_current`/`step_total` read `6/10`. Both absent for a
        /// generation that declared no run, where the numerals fall back to
        /// the plan pair.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        run_position: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        run_length: Option<u32>,
        /// Whether the declared run has finished — every step through the
        /// run's `--through` is closed. The server's own fact, read from the
        /// arc log where `run_position`/`run_length` are read, so a surface
        /// never derives it from the counters and disagrees with the log
        /// about one arc. False (and off the wire) for an undeclared run, a
        /// run still walking, and a step parked or reopened after the run
        /// closed. Distinct from readiness: a finished run under a wheel is
        /// not offered until its audit marks.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        run_complete: bool,
        /// What `step_current` *is* — the latest `step-start` declaration's
        /// title, so a display can say more than a counter.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        step_title: Option<String>,
        /// When the arc was last touched: the newest arc log line's timestamp
        /// for its current generation, ISO-8601 UTC. Absent for an arc whose
        /// generation has logged nothing — which for an arc created before
        /// creation wrote a birth record is the ordinary case.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        last_activity: Option<String>,
        /// Which of this arc's documents exist, as **absolute** paths ([D138]).
        /// The deck composes nothing: the server resolves them where the main
        /// root is known and hands them over whole.
        #[serde(default, skip_serializing_if = "ArcDocuments::is_empty")]
        documents: ArcDocuments,
        /// What that plan's Review Record says about the document on disk now:
        /// `reviewed` | `stale` | `never-reviewed`, `tugtool_core::plan::
        /// ReviewState::as_str` verbatim. Absent when the arc records no plan,
        /// when the file cannot be read, or when it does not parse as a plan —
        /// absence is "nothing to say", never an accusation.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        review: Option<String>,
        /// True when that plan is a **task list** — the steps and the ledger
        /// and nothing else — rather than a document devised against the
        /// skeleton. An arc worked directly writes one for itself before its
        /// first round; the two documents are otherwise identical here, so
        /// this is what lets a face draw the phases the arc actually has.
        /// False when the arc records no plan, or when it cannot be read.
        #[serde(default, skip_serializing_if = "is_false")]
        task_list: bool,
        /// That plan's ledger, in source order — one entry per declared step.
        ///
        /// Sent for the same reason `review` is, and read off the same parse:
        /// a surface asking what this arc's walk *is* has no other source.
        /// Empty when the arc records no plan, when the file cannot be read,
        /// or when it does not parse — the same silence `review` keeps.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        steps: Vec<ArcStep>,
        /// The arc's stages and steps in time ([`ArcTimeline`]). Absent when
        /// the log holds no current generation for the arc.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        timeline: Option<ArcTimeline>,
        /// The base branch the arc was created from.
        base: String,
        /// Number of commits on the arc branch past its base.
        rounds: u32,
        /// The arc worktree's **absolute** path, resolved against the main
        /// repository root — which the sender knows and the receiver does not,
        /// since a project directory may itself be a linked worktree. No
        /// consumer composes it with anything.
        worktree: String,
        /// True when the arc worktree has uncommitted changes.
        worktree_dirty: bool,
        /// `base..branch` name-status files.
        files: Vec<ChangesetFile>,
        /// Round commit subjects, newest first (`git log base..branch`) —
        /// what the release discard preflight lists ([P14]).
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        round_subjects: Vec<String>,
        /// The maintained draft — the arc's eventual squash/join message
        /// ([P23], Spec S10) — when one exists.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        draft: Option<ChangesetDraft>,
        /// Commits the base branch has gained past this arc's merge-base.
        /// Absent (0) means the arc already contains the base tip.
        #[serde(default, skip_serializing_if = "is_zero")]
        base_ahead: u32,
        /// Base-checkout uncommitted paths this arc also changes — the
        /// landing's `base-dirt` refusal, said the moment it becomes true
        /// rather than at the join.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        base_overlap: Vec<String>,
        /// Where this arc's rounds went the last time its base moved under it
        /// — the settled mark's text, from the arc log's `replayed` line.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        last_replay: Option<String>,
        /// What the last green verify said about the tree a join would land:
        /// the head, the base it was verified onto, and whether both still
        /// stand. Absent when nothing has verified this arc. It says; it
        /// gates nothing ([D149]).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        fit: Option<ArcFit>,
        /// The checks the last verify left red at the arc's head, read from
        /// the test ledger only while the arc is stopped on its question —
        /// the line the asking card shows toward the join counts them. Empty
        /// for every other arc, and for an ask with none.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        red_checks: Vec<String>,
        /// Paths a replay stopped on, when the last attempt conflicted. Held by
        /// the engine rather than derived from git, because the answer is about
        /// an attempt rather than about a state.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        replay_conflict_paths: Vec<String>,
        /// The base-motion engine's quiet re-stamp on this arc: a job running
        /// now and its horizon, or why the last one handed the arc to its
        /// audit stage. Held by the engine for the same reason as
        /// `replay_conflict_paths` — it is about an attempt. Absent when there
        /// is nothing to say.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        restamp: Option<ArcRestamp>,
        /// Why the arc's audit no longer stands, when it is stale: `head` (a
        /// round landed after it), `base` (the base moved), or `both`. The
        /// same derivation as `stage == "audit-stale"`, split by endpoint.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        audit_staleness: Option<String>,
        /// The join's state for this arc — its blockers, the paths a merge onto
        /// the base conflicts on, what runs on it, and the offer.
        ///
        /// This is the join's single source of truth ([P01]); the client
        /// holds no durable copy of any of it. Absent from an older server,
        /// which reads as "nothing to say" and leaves the face where it was.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        join: Option<ArcJoinState>,
        /// The server-driven run working this arc, when one is ([P01]).
        ///
        /// Beside `stage`, never folded into it: `stage` says what the arc is
        /// doing in git, this says which stage of the run is driving it, and a
        /// stopped run is exactly the state where the two must both be sayable.
        /// Absent for every hand-driven arc, and from an older server.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        arc: Option<ArcRunState>,
    },
}

/// What a run is doing on one arc — the wire spelling of
/// `tugarc_core::ops::ArcRunState`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ArcRunState {
    /// The stage last rotated: `devise` | `review` | `implement`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stage: Option<String>,
    /// Why the arc stopped, when it did. Cleared by the next rotation.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stopped: Option<String>,
    /// The stage it stopped *in* — not necessarily `stage`, since a refused
    /// rotation stops in the stage it was trying to leave.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stopped_stage: Option<String>,
    /// The stop's own sentence, as the tail of "the arc stopped … because …"
    /// — the English for `stopped`'s log word, composed server-side so no
    /// face keeps a second table of a closed vocabulary. Absent from an older
    /// server, and for a word no stop reason claims.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stopped_why: Option<String>,
    /// Whether the arc reached its terminal line.
    #[serde(default, skip_serializing_if = "is_false")]
    pub done: bool,
    /// The arc's most recent note — what it last did, in its own words
    /// (`compacted at 0.73 > 0.60`). The record has always carried the notes;
    /// only the wire lacked them, so the placard had nothing to show.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    /// The question the arc is stopped on, in the stage's own words; absent
    /// unless it is stopped on one. Never read from [`Self::note`]: a Keep
    /// Stopped is a later note, and leaves the question standing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub question: Option<String>,
    /// **What the wheel is waiting for, whenever it waits** — one composed
    /// sentence, or absent when the wheel is not waiting.
    ///
    /// The wheel judges an arc only at a settled idle edge, so an arc whose
    /// step boundary held open by a background job is an edge it cannot
    /// reach. That is correct and it is also indistinguishable, from any face,
    /// from a wheel that has stopped working — which is what every report of a
    /// hung arc has actually been. The sentence is composed server-side, in
    /// one place, so the card and `tugtool arc status` cannot word the same
    /// fact two ways.
    ///
    /// **Never present for a turn in flight**: a stage working is not a wheel
    /// waiting, and a line saying so on every tick of ordinary work is where
    /// the one real wait would go unread.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub waiting: Option<String>,
}

/// What the last green verify said about the tree a join would land.
///
/// Both endpoints, because the fit is the arc replayed onto the live base: a
/// base that moved after a green verify leaves the recorded head untouched
/// while making the verified tree no longer the tree a join would land.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ArcFit {
    /// The head the fit was verified at, full sha.
    pub head: String,
    /// The base tip that head was verified onto, full sha.
    pub base: String,
    /// Whether both endpoints still stand. Derived on every recompute, never
    /// stored.
    pub current: bool,
    /// The arc branch has moved past `head` since the verify.
    #[serde(default)]
    pub head_moved: bool,
    /// The base branch has moved past `base` since the verify.
    #[serde(default)]
    pub base_moved: bool,
}

/// The quiet re-stamp's state on one arc ([L33]'s three parts on the wire):
/// a job that is running says since when and when its horizon falls, so a
/// face can say "re-stamp running" rather than "stale" and a Re-audit press
/// can refuse with it; a job that seated the audit says why.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct ArcRestamp {
    /// When the running job began, RFC 3339. Absent when none is running.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub running_since: Option<String>,
    /// When the running job's horizon falls, RFC 3339: at it the verify is
    /// killed, and past it a Re-audit press takes the arc back.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deadline: Option<String>,
    /// Why the last quiet job could not re-stamp and seated the audit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seated_why: Option<String>,
    /// The re-audit's identity: one per story, minted when it starts and
    /// shared by the transcript row that tells it. Absent when nothing runs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_id: Option<String>,
    /// `waiting`, `replaying`, `verifying`, `marking` or `seating`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub phase: Option<String>,
    /// The wait's sentence while `phase` is `waiting`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub waiting: Option<String>,
    /// When the wait began, RFC 3339.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub waiting_since: Option<String>,
    /// What moved the base.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trigger: Option<ArcRestampTrigger>,
    /// One row per surface the verify planned, in plan order.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub surfaces: Vec<ArcRestampSurface>,
    /// The run id of the run that most recently ended on this arc, so a face
    /// holding a row whose closing frame has not reached it yet reads it as
    /// finishing rather than interrupted.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_run_id: Option<String>,
}

/// What moved the base under a re-audit: the new tip, its subject, and the
/// arc it joined when the tip is a join's squash.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct ArcRestampTrigger {
    pub sha: String,
    #[serde(default)]
    pub subject: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub arc: Option<String>,
}

/// One surface of a re-audit's verify, as it stands.
/// `passed` and `total` count `unit`s: a surface whose checks recorded what
/// they ran counts tests, and any other counts its checks.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct ArcRestampSurface {
    pub name: String,
    /// `pending`, `running`, `pass`, `fail` or `skipped`.
    pub status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub passed: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub total: Option<u64>,
    /// What the counts count: `test` or `check`. Absent without counts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
    /// Every check stood on an earlier green record, so nothing ran.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub reused: bool,
    /// Wall time in whole milliseconds, once the surface lands — whole,
    /// because the restamp fact compares by `Eq`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ms: Option<u64>,
    /// When the surface started, RFC 3339.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub started_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

/// The join pipeline's state for one arc — the single durable source every
/// client reads ([P01] of the join-pipeline plan).
///
/// Before this block existed, the join's truth was assembled at render time
/// from four separate client stores stitched together by string equality, and
/// every missed stitch rendered as nothing happening at all. The server already
/// knew each of these facts; publishing what it knows is what makes the
/// mismatch class unrepresentable rather than merely fixed.
///
/// Additive on the wire: an older deck ignores the block and behaves exactly as
/// it did, and an older server sends none, which parses as "nothing to say".
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ArcJoinState {
    /// `blocked` | `previewed` | `conflicted`. `conflicted` is a ready arc
    /// whose live merge onto the base tip conflicts: the board runs that
    /// merge before it offers, and names the paths in `conflicts`. An arc
    /// whose replay conflicted is `blocked` with a `conflicted` blocker.
    ///
    /// **Derived on every recompute, never stored.** The board reads git and
    /// assembles; there is no state machine holding a phase that reality could
    /// drift away from.
    pub phase: String,
    /// What would refuse a join right now. Non-empty means `phase` is
    /// `blocked`.
    ///
    /// Never cached server-side: every one of these answers to working-tree
    /// state, which moves without moving a commit.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub blockers: Vec<ArcJoinBlocker>,
    /// The paths a ready arc's live merge onto the base tip conflicts in;
    /// empty when the merge is clean or was not asked.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub conflicts: Vec<String>,
    /// What is running on this arc right now — `"join"` or `"resolve-base"`
    /// — and absent when nothing is (Spec S01).
    ///
    /// The one fact here that is not durable, deliberately: occupancy is
    /// in-process state, so a restart clears it by construction. It is on the
    /// wire because a reload mid-run otherwise renders a running fold as
    /// absence — the server knows, so the wire should say.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run: Option<String>,
    /// The join this arc is ready for, standing until it is taken or the work
    /// moves on.
    ///
    /// Raised when the arc is ready — its audit stands on the live base, so
    /// its fit was verified against exactly the tree the join lands — and
    /// nothing refuses or occupies it. Durable and derived rather than pushed:
    /// a fact that a reload can lose is a fact that leaves a ready arc sitting
    /// unmentioned.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offer: Option<ArcJoinOffer>,
    /// What this ready arc needs from the user: present while its `offer`
    /// stands. The surface that reveals itself on "this arc needs you" keys
    /// on it, by the arc's work rather than its heads, so a replay that
    /// rewrites the head does not re-reveal the same work.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attention: Option<ArcJoinAttention>,
    /// The fold that stands over this arc — the base work committed to clear
    /// its join, when one has been and has not been undone or superseded.
    ///
    /// Durable, and read from the op log rather than pushed: a receipt a
    /// reload can lose is a receipt the user cannot check the act against,
    /// and this one names a commit made on
    /// *their* base out of *their* uncommitted work. Reported on the blocked
    /// and unblocked arms alike, because the fold is a thing that happened
    /// rather than a state the arc is in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolved_base: Option<ArcResolvedBase>,
}

/// What a fold did, read back from the op it recorded.
///
/// It retires by itself: a join lands the arc and the fold beneath it stops
/// being the newest thing that happened, an undo marks the op reversed. So
/// nothing has to remember to take the receipt down, which is what a receipt
/// on a live surface has to get right.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ArcResolvedBase {
    /// The op's sequence number — what an Undo names when it reverses it.
    pub seq: u64,
    /// The commit the fold made on the base. Absent when the fold only dropped
    /// copies the arc already carried, which makes no commit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commit: Option<String>,
    /// The base branch the fold committed onto.
    pub base: String,
    /// Paths folded into that commit.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub folded: Vec<String>,
    /// Paths dropped as the arc's own bytes.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub dropped: Vec<String>,
    /// Folded paths that were another live session's work in progress, mapped
    /// to that session's display name.
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub folded_from: std::collections::BTreeMap<String, String>,
}

/// The join an arc is ready for, as a fact rather than an ask.
///
/// Everything before it is the machine's: the audit that verified the fit of
/// exactly the tree a join lands. This is where that work stops and a person
/// decides. The decision
/// surface is the Changes shade — the offer is what the shade shows and what
/// summons it, so this carries what a person needs to see and nothing that
/// belongs to a dialog.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ArcJoinOffer {
    /// Identifies this offer, so a surface can tell one from the next.
    ///
    /// Derived rather than random: `<arc>:<base_sha>:<arc_head>`. The
    /// derivation is what makes it stable across recomputes — the offer is
    /// re-derived from durable state on every one, so an id that changed each
    /// time would re-summon the shade endlessly — and what makes it change the
    /// moment any of those three facts does, so new work summons it again.
    pub request_id: String,
    pub base_sha: String,
    pub arc_head: String,
    /// What a surface remembers having shown: the arc's authored work, stable
    /// across a base-motion replay and new the moment a round lands.
    ///
    /// `request_id` and `arc_head` both move when the base moves, because a
    /// replay rewrites every round onto the new base, so a surface keyed on
    /// either re-reads a neighbour's join as new work here. This one is minted
    /// from the rounds' count and messages, which the replay keeps.
    #[serde(default)]
    pub work_id: String,
    /// The message this join would land with, composed exactly as the landing
    /// itself would compose it.
    ///
    /// Display, not identity: it is deliberately absent from `request_id`, so
    /// editing the draft while the offer stands does not mint a new offer.
    #[serde(default)]
    pub message: String,
    /// `"draft"`, `"description"`, or `"fallback"` — which precedence arm the
    /// message came from, so a forgotten draft says so instead of landing a
    /// branch description silently.
    #[serde(default)]
    pub message_source: String,
}

/// Why a ready arc needs the user, and a key that changes when the reason
/// does.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ArcJoinAttention {
    /// `offer` — the one reason a ready arc needs the user now that the
    /// join has no resolve run to get stuck or to ask.
    pub kind: String,
    /// `<work_id>:offer` — names the work, so a replay that rewrites the
    /// head does not re-reveal the same offer.
    pub key: String,
}

/// The resolver's account of what it finished in a crossing's pair checkout
/// (Spec S02): each file and how it was reconciled, and any question it asked
/// instead of finishing.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CrossingReport {
    pub files: Vec<CrossingReportFile>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub question: Option<CrossingReportQuestion>,
    #[serde(default)]
    pub notes: String,
}

/// One file's account in the resolver's report.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CrossingReportFile {
    pub path: String,
    #[serde(default)]
    pub resolved_by: String,
    #[serde(default)]
    pub what_each_side_did: String,
    #[serde(default)]
    pub reconciliation: String,
    /// `kept` | `redone` for a path an algorithmic rung decided and the
    /// resolver reviewed; absent for one the resolver finished itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub audit: Option<String>,
}

/// The escalation the resolver raised and the answer it was given, kept so the
/// question survives past the dialog that answered it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CrossingReportQuestion {
    pub question: String,
    #[serde(default)]
    pub answer: String,
}

/// One reason a landing would be refused.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ArcJoinBlocker {
    /// `off-base` | `base-dirt` | `stale-journal` | `empty`.
    pub kind: String,
    /// The situation as a short phrase — the dialog's title row.
    pub title: String,
    /// The human sentence — the same one the CLI's execute path returns.
    pub detail: String,
    /// The offending paths, for `base-dirt`; empty otherwise.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub paths: Vec<String>,
    /// What a `Resolve` on this blocker would do, when one can. Absent on the
    /// kinds nothing at the card can clear, which are reported all the same.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remedy: Option<ArcJoinRemedy>,
}

/// The one way out of a blocker, and the sentence that explains it. The
/// remedy is never in the button — the sentence carries it, the control is
/// always `Resolve` — and it is always pressable ([L31]): a blocker either
/// carries an act or carries no remedy at all.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ArcJoinRemedy {
    /// What Resolve will do, as one sentence.
    pub explain: String,
}

/// `skip_serializing_if` for a count whose zero means "nothing to say".
fn is_zero(n: &u32) -> bool {
    *n == 0
}

/// The workspace-scoped changeset snapshot, delivered on the CHANGESET feed
/// (0x23).
///
/// Embeds the branch / ahead-behind / HEAD header (the retired git card's
/// data) plus every owner's attributed files and the unattributed remainder.
/// Composition rules live with the feed; this is the wire contract, mirrored
/// in `tugdeck/src/lib/changeset-types.ts` and guarded by the shared golden
/// fixture `tugdeck/src/__tests__/fixtures/changeset-snapshot.golden.json`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ChangesetSnapshot {
    /// Canonical key of the workspace the snapshot was computed in.
    /// Serialized like every other snapshot feed's spliced key.
    #[serde(default)]
    pub workspace_key: String,
    /// Current branch name, or "(detached)" if HEAD is detached.
    pub branch: String,
    /// Number of commits ahead of upstream.
    pub ahead: u32,
    /// Number of commits behind upstream.
    pub behind: u32,
    /// SHA of HEAD commit.
    pub head_sha: String,
    /// Subject line of HEAD commit.
    pub head_message: String,
    /// One entry per owner (session or arc) with attributed files.
    pub changesets: Vec<ChangesetEntry>,
    /// Dirty files no owner claims.
    pub unattributed: Vec<UnattributedFile>,
    /// Dirty files no card surfaces — claimable orphans ([D120]). Empty in
    /// the common case; populated when every owner of a dirty file is a
    /// closed session or a session rooted on another repo.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub orphaned: Vec<OrphanedFile>,
}

/// Which of an arc's documents exist, with the first heading of each, and
/// the text of its idea and sketch records.
///
/// Absolute paths, present only when the file is on disk. The title rides along
/// because the deck has no filesystem: a surface that wants to name a document
/// cannot open it ([F07]). The records ride as their text for the same
/// reason, heading and `Source:` line taken off; a record is not a document.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct ArcDocuments {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub brief: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub brief_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tasks: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tasks_title: Option<String>,
    /// The sketch record's text, what the Sketch panel shows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sketch_text: Option<String>,
}

impl ArcDocuments {
    /// True when the arc has no document at all — the shape that is omitted
    /// from the wire rather than sent empty.
    pub fn is_empty(&self) -> bool {
        self.brief.is_none() && self.plan.is_none() && self.tasks.is_none()
    }
}

/// An arc that exists only as documents: `.tug/arcs/<name>/` with no
/// `tugarc/<name>` branch yet ([P04]).
///
/// This is the planning phase in flight — a brief written, a plan being
/// devised — made visible as an arc rather than as loose paperwork. It is
/// deliberately *not* a `ChangesetEntry::Arc`: that entry carries a worktree,
/// a base, rounds, and files, none of which a branchless arc has. A
/// `arc create` turns this row into a live one rather than adding a second.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DocumentArcEntry {
    /// `arc_owner_key(repo, name)` — the same identity a live arc wears, so
    /// a card bound before the branch exists still finds its own row (R01).
    pub owner_id: String,
    /// The arc name, which is also its display identity.
    pub display_name: String,
    /// The documents themselves. Never empty — a directory holding neither is
    /// not listed.
    pub documents: ArcDocuments,
    /// `reviewed` | `stale` | `never-reviewed` for the plan, when there is one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub review: Option<String>,
    /// True when that plan is a **task list** rather than a document devised
    /// against the skeleton — the same bit `ChangesetEntry::Arc` carries, and
    /// read off the same parse. A surface pairs it with `review`: a task list
    /// has no review stage, so `never-reviewed` on one is a phase the arc
    /// does not have rather than an obligation it is behind on.
    #[serde(default, skip_serializing_if = "is_false")]
    pub task_list: bool,
    /// Ledger rows the plan declares. 0 when there is no plan yet.
    pub step_total: u32,
    /// Ledger rows reading `done`.
    pub steps_done: u32,
    /// Ledger rows reading anything but `pending` — done *or* in progress.
    /// Two facts, two fields: a plan whose first row is `in progress` with
    /// nothing finished is begun rather than unstarted.
    pub steps_begun: u32,
    /// The arc's *recorded* kind ([B01]): `"plain"` | `"planned"`. The same
    /// fact [`ChangesetEntry::Arc`] carries, on the row an arc wears *before*
    /// its branch exists — which is where every plain arc begins, since its
    /// door writes the documents, records the kind, and creates no worktree.
    /// Absent means the log never said, and never means plain.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub arc_kind: Option<String>,
    /// The run driving this arc, when one is open.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub arc: Option<ArcRunState>,
    /// The session bound to this arc — at most one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bound_session: Option<String>,
}

/// A cycle, as the aggregate sends it: a set of briefs the user means to land
/// together, each tied to the arc that carries it, with every entry's state
/// derived from the arc log on the server.
///
/// Composed in tugcast from `tugarc-core`'s cycle view, which this crate
/// cannot name; the fields are that view's, as they are. Mirrored in
/// `tugdeck/src/lib/changeset-types.ts` and guarded by the aggregate golden
/// fixture.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CycleWire {
    /// The cycle's id, eight hex characters.
    pub id: String,
    pub name: String,
    pub created: String,
    /// When the record last changed; the list is ordered by it, newest first.
    pub updated: String,
    /// The checkout the cycle belongs to, absolute.
    pub project_dir: String,
    /// The session that wrote the cycle, when one did.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created_by: Option<String>,
    /// The cycle's emblem id, once tugcast has given it one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub emblem: Option<String>,
    /// The series hue 1 to 8 the emblem wears; absent for the ink.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tint: Option<u8>,
    pub entries: Vec<CycleEntryWire>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sketches: Vec<CycleSketchWire>,
    /// How many entries have joined.
    pub landed: u32,
    /// How many listed entries have joined: the run's progress, which an
    /// entry nobody listed does not count toward.
    #[serde(default)]
    pub run_landed: u32,
    /// How many listed entries there are that were neither dropped nor
    /// stubs: the scoped work, which a stub does
    /// not count toward.
    #[serde(default)]
    pub run_total: u32,
    /// How many entries are stubs, counted beside the scoped work.
    #[serde(default)]
    pub stubs: u32,
    /// How many spikes on the cycle are still to be answered, counted beside
    /// the scoped work.
    #[serde(default)]
    pub questions: u32,
    /// How many items of the cycle's checklists are settled, and how many
    /// there are, leaving out a list that was dropped.
    #[serde(default)]
    pub checked: u32,
    #[serde(default)]
    pub items: u32,
    /// Whether the cycle is finished and waiting for the user's move to
    /// Completed: every entry settled, something landed, and not yet moved.
    /// Carried only on an open cycle, so a surface can draw the band that
    /// offers the move; a closed cycle is already moved and never carries it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub finished: bool,
    /// When the cycle was shelved, while it is. A shelved cycle is open and
    /// is carried so a surface can list it apart; no tray draws it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shelved: Option<String>,
    /// When the cycle closed, on a closed cycle: the latest time any of its
    /// entries settled, derived on the server and never stored.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub closed_at: Option<String>,
    /// The keeper's log, newest first, at most fifty acts. It carries what
    /// was done and why, and nothing about what the doing cost.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub acts: Vec<CycleActWire>,
    /// The keeper's note that unlisted work landed since a brief still ahead
    /// last changed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stale: Option<CycleStaleWire>,
    /// What the user told the keeper, or the queue, not to do again: each
    /// pin, then each arc taken off.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub corrections: Vec<CycleCorrectionWire>,
    /// The keeper's most recent run on the cycle: when, whether it ran, and
    /// each change it dropped or had refused. Carried, not drawn.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_run: Option<CycleRunWire>,
}

/// What a keeper act or one of the user's corrections concerns: a sketch,
/// by its letter; an entry, by its number; or the cycle itself.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "on", rename_all = "kebab-case")]
pub enum CycleSubjectWire {
    Sketch { letter: String },
    Entry { n: u32 },
    Cycle,
}

/// One change the keeper made to a cycle, as its log shows it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CycleActWire {
    /// The act's id, which never changes. Absent on an act logged before
    /// acts had one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub at: String,
    /// The change's kind: one of the keeper's change names, or `stale`.
    pub kind: String,
    /// What the act changed. Absent on an act logged before acts said so.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subject: Option<CycleSubjectWire>,
    /// The sentence the log shows.
    pub what: String,
    /// The keeper's reason, one whole sentence, when it gave one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub why: Option<String>,
    /// The sessions, and turns of them, the change rests on.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub evidence: Vec<CycleEvidenceWire>,
}

/// Something the user told the keeper, or the queue, not to do again, on
/// what it concerns.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CycleCorrectionWire {
    /// `pin` for a change the keeper may not make again, `taken-off` for an
    /// arc its list may not bring back.
    pub kind: String,
    pub subject: CycleSubjectWire,
    /// What will no longer be done, as one sentence composed on the server.
    pub holds: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<String>,
    /// The session, and the turn of it, the correction rests on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turn: Option<u32>,
    /// What the user said in that turn, when it may be kept. A private
    /// session's words are never carried.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub words: Option<String>,
}

/// A session, and the turn of it, an act rests on. The session id travels
/// bare; the deck's session identity stores resolve it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CycleEvidenceWire {
    pub session: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turn: Option<u32>,
}

/// Unlisted work that landed since some brief ahead last changed.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CycleStaleWire {
    pub at: String,
    /// The numbers of the unlisted entries that landed.
    #[serde(default)]
    pub landed: Vec<u32>,
    /// The briefs ahead that are older than one of those landings, as paths
    /// relative to the project root.
    #[serde(default)]
    pub briefs: Vec<String>,
}

/// The keeper's most recent run on a cycle.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CycleRunWire {
    pub at: String,
    /// `ran`, `failed` or `off`.
    pub outcome: String,
    /// Why the run failed, for `failed`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(default)]
    pub returned: u32,
    #[serde(default)]
    pub applied: u32,
    /// Every change dropped before apply or refused at it.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rejected: Vec<CycleRejectedWire>,
}

/// A change the keeper did not make, and why.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CycleRejectedWire {
    /// The change's kind, or `unknown`.
    pub change: String,
    /// `dropped` or `refused`.
    pub how: String,
    pub reason: String,
}

/// One entry of a cycle: a brief, the arc it is tied to, and its state; or a
/// spike or a checklist, with its record.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CycleEntryWire {
    /// The entry's number, from 1, in the order added.
    pub n: u32,
    /// What the entry is: `arc`, `stub`, `spike` or `checklist`.
    #[serde(default = "arc_by_default")]
    pub kind: String,
    /// The id of the spike or checklist the entry is, present exactly on one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub work_id: Option<String>,
    /// The spike the entry is, whole; absent on one whose record is gone.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spike: Option<SpikeWire>,
    /// The checklist the entry is, whole; absent on one whose record is gone.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checklist: Option<ChecklistWire>,
    /// The entries a spike's answer suggests dropping that can still be
    /// dropped and that the user has not said to keep.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub suggested: Vec<u32>,
    /// The brief's path as the record holds it, relative to its project;
    /// empty on a spike or a checklist, which has none.
    pub brief: String,
    /// The project the brief is in and its arc runs in, when it is not the
    /// cycle's own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
    /// The brief's absolute path, present only when the file is on disk —
    /// the deck has no filesystem, so a surface that names the brief cannot
    /// open it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub brief_path: Option<String>,
    /// The brief's first heading, read beside `brief_path`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub brief_title: Option<String>,
    /// The brief record's id, the entry's link to its brief; absent on an
    /// entry no record answers for.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub brief_id: Option<String>,
    /// The arc the entry was queued for, or the one that carries it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// A short label a person gave the queued arc.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// The session, and its turn, that stated the queued arc.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stated_by: Option<CycleStatedByWire>,
    /// Whether the entry was put on the cycle as planned work; an entry an
    /// arc opened on with nobody listing it is not counted against the run.
    #[serde(default = "listed_by_default")]
    pub listed: bool,
    /// The arc the entry is tied to, by name and generation start.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub arc: Option<CycleArcWire>,
    /// The entries this one waits on, by number.
    #[serde(default)]
    pub waits: Vec<u32>,
    /// Those of `waits` that are not met yet, by the one rule for what meets
    /// a wait on each kind of entry.
    #[serde(default)]
    pub open_waits: Vec<u32>,
    /// The letters of the cycle's sketches this entry came from.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub from: Vec<String>,
    /// Free text, for a gate that is not an entry.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    /// What a brief promised for this entry, while no brief is written for
    /// it; present exactly on a stub.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stub: Option<CycleStubWire>,
    /// The group a person gave the entry, a short label.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    pub added: String,
    /// `joined` | `running` | `done` | `dropped` | `stub` | `ready` |
    /// `waiting`, derived from the arc log in the same pass that composes the
    /// arc rows beside it, or from the record of a spike or checklist. `done`
    /// is a spike that is answered or a checklist with every item settled;
    /// `dropped` is an entry whose arc was discarded or that was given up by
    /// hand; `stub` is an entry a brief promised and no brief has been
    /// written for.
    pub state: String,
    /// The commit the linked arc joined as, in the arc log's short
    /// spelling, present exactly while the entry reads joined.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub joined_as: Option<String>,
    /// Every stage rotation of the linked arc's current generation, oldest
    /// first: the history of the sessions that worked the entry.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub stages: Vec<CycleStageWire>,
    /// `arc_owner_key` of the linked arc, present only when the link is the
    /// arc's current generation — the key its arc row wears in the same
    /// frame, so a surface goes from entry to row without matching names.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner_id: Option<String>,
    /// The session bound to the linked arc, this instance's view, read as
    /// the arc row reads it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bound_session: Option<String>,
    /// The bound session's callsign, absent exactly when `bound_session` is
    /// or when the ledger has not named the line yet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bound_callsign: Option<String>,
    /// The sessions that worked a landed arc, one per line of work, in the
    /// order each began. It is a record and never a binding: `bound_session`
    /// alone says a session is on the arc now. A session that is private, or
    /// whose privacy this ledger cannot answer for, is left out.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub worked_by: Vec<CycleWorkedByWire>,
    /// The name the arc was listed under, when it opened under another.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub listed_as: Option<String>,
    /// The cycle the entry was adopted from, by id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub adopted_from: Option<String>,
}

/// An entry written before the mark existed was planned work.
fn listed_by_default() -> bool {
    true
}

/// An entry with no kind of its own is a brief's.
fn arc_by_default() -> String {
    "arc".to_string()
}

/// A spike: a test made to answer one question. On a cycle's entry, or among
/// the project's own.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SpikeWire {
    /// The record's id, which a press names it by.
    pub id: String,
    /// What to call it: its name, or its question when it has none.
    pub title: String,
    pub question: String,
    /// `open` | `answered` | `dropped`.
    pub state: String,
    /// `blocks` | `informs`: whether what waits on it waits.
    pub effect: String,
    /// What was made to find out; absent until somebody says.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tried: Option<SpikeTriedWire>,
    pub options: Vec<SpikeOptionWire>,
    /// The session that took the question up, when it may be named, with its
    /// callsign: its live segment while it has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub taken_by: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub taken_callsign: Option<String>,
    /// That session's line, which a rotated segment is still found by, and
    /// when it took the question up. Present only with `taken_by`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub taken_line: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub taken_at: Option<String>,
    /// Whether that session is live, so the answer is being found out now.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub taken_live: bool,
    /// The number of the option the findings point to, and why, while the
    /// question is open.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lean: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lean_why: Option<String>,
    /// The number of the option chosen, while one is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub answer: Option<u32>,
    /// The entries the user said to keep when the answer suggested dropping
    /// them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub kept: Vec<u32>,
    /// When it was answered or dropped; absent while it is open.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub settled_at: Option<String>,
    /// The brief it was written up in, relative to the project, and that
    /// file's absolute path when it is on disk.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub brief: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub brief_path: Option<String>,
    pub created: String,
    pub updated: String,
    /// The session that recorded it, when one is known to be public.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created_by: Option<String>,
}

/// What was made to answer a spike, and at most one of the places it is.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SpikeTriedWire {
    /// `mockup` | `code`.
    pub by: String,
    pub name: String,
    /// The file it is in, as recorded, and its absolute path when that file
    /// is on disk.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commit: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session: Option<String>,
}

/// One answer a spike's question could have.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SpikeOptionWire {
    pub n: u32,
    pub label: String,
    /// What was found about it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub found: Option<String>,
    /// The entries this answer would make pointless.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub drops: Vec<u32>,
}

/// A checklist: small things to do. On a cycle's entry, or among the
/// project's own.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ChecklistWire {
    /// The record's id, which a press names it by.
    pub id: String,
    pub name: String,
    /// `open` | `standing` | `settled` | `dropped`.
    pub state: String,
    /// Whether its items are done in order.
    pub ordered: bool,
    pub items: Vec<ChecklistItemWire>,
    /// When its last item was settled or it was dropped; absent while it is
    /// open.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub settled_at: Option<String>,
    pub created: String,
    pub updated: String,
    /// The session that recorded it, when one is known to be public.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created_by: Option<String>,
}

/// One thing to do on a checklist.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ChecklistItemWire {
    pub n: u32,
    pub text: String,
    /// `open` | `done` | `dropped` | `sketched`.
    pub state: String,
    /// Whether it can be checked now: it is open, and on an ordered list it
    /// is the first that is.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub can_check: bool,
    /// The sketch it was made, by id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sketch: Option<String>,
}

/// What a stub holds: what the work is, and the brief
/// that promised it, read on the server because the deck has no filesystem.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CycleStubWire {
    /// The promised work, in the promising brief's words.
    pub text: String,
    /// The promising brief's path, relative to the project.
    pub brief: String,
    /// The promising brief's absolute path, present only when the file is
    /// on disk.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub brief_path: Option<String>,
    /// The promising brief's first heading, read beside `brief_path`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub brief_title: Option<String>,
    /// The session writing this entry's brief, present only while that
    /// session's line is live: the live segment, which is what a card is
    /// found by. A session closed mid-brief leaves the entry to be taken up
    /// again.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub taken_by: Option<String>,
    /// That session's callsign, when the ledger has named it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub taken_callsign: Option<String>,
}

/// Who stated a queued arc: a session and, when known, its turn. The session
/// id travels bare; the deck's session identity stores resolve it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CycleStatedByWire {
    pub session: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turn: Option<u32>,
}

/// The arc a cycle entry is tied to: its name and its generation's start.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CycleArcWire {
    pub name: String,
    /// The generation's start in the arc log's ISO form; absent when the log
    /// never recorded the arc.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created: Option<String>,
    /// The checkout whose arc log holds the arc, when that is not the
    /// cycle's own: an arc opened in another project on this cycle's brief.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
}

/// One line of work that ran stages of an arc that has landed.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CycleWorkedByWire {
    /// The segment of the line its last stage ran in.
    pub session_id: String,
    /// The line's callsign; absent when the ledger has not named it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub callsign: Option<String>,
    /// When the line's work on the arc began: the arc's own start for the
    /// line that opened it, else the line's first stage rotation.
    pub at: String,
}

/// The newest arc a line of work landed, for the title of a session whose
/// line is open. It says nothing about what the session is bound to.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct LandedArcWire {
    pub name: String,
    /// The line that worked it, the key every segment of it resolves to.
    pub line_id: String,
    /// The segment of the line its last stage ran in.
    pub session_id: String,
    pub landed_at: String,
}

/// One stage rotation of an entry's arc. The session id travels bare; the
/// deck's session identity stores resolve it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CycleStageWire {
    /// The stage's lowercase name: `devise`, `review`, `implement`, `audit`.
    pub stage: String,
    pub session_id: String,
    /// The model the stage was rotated with; `None` is the account default.
    #[serde(default)]
    pub model: Option<String>,
    pub at: String,
}

/// One sketch on a cycle: the sketch store's id under the cycle's letter, with
/// the words a row shows for it. Both are read from the store's newest version
/// and both are absent when the store holds no text for the id.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CycleSketchWire {
    pub letter: String,
    pub id: String,
    pub added: String,
    /// What the sketch says is wanted: its first paragraph. Read on the
    /// server ([D138]); absent when the store holds no text for the id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub want: Option<String>,
    /// The sketch's whole body, with its heading and `Source:` line taken off.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    /// The record id of the brief that wrote the sketch up, when that brief
    /// led to further briefs and has no arc of its own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub brief_id: Option<String>,
    /// When the sketch was dropped by hand, as one no entry will come from.
    /// Absent, and with no entry naming it, the sketch is still pending.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dropped: Option<String>,
    /// `at-the-time` or `afterwards`: whether the sketch was written while
    /// its conversation went on or filled in from what was left of it.
    /// Absent when no sketch record answers for the id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub written: Option<String>,
    /// The turns the sketch came from.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sources: Vec<CycleSourceWire>,
    /// The letter of the earlier sketch this one follows. Absent, the sketch
    /// is a want of its own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub follows: Option<String>,
    /// A proposal that the sketch is a want of its own, while it waits on
    /// the user. One the user declined or confirmed is not carried here.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proposal: Option<CycleProposalWire>,
    /// The user's confirmation that the sketch is a want of its own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confirmed: Option<CycleConfirmationWire>,
    /// The sketch's text as it stood before its newest version, newest
    /// first.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub versions: Vec<CycleSketchVersionWire>,
}

/// A proposal that a sketch is a want of its own, waiting on the user.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CycleProposalWire {
    /// Why, in one sentence.
    pub reason: String,
    /// Who proposed it, as the record holds it: a session's id, or `keeper`.
    /// Absent when the record keeps none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub by: Option<String>,
    pub at: String,
}

/// The user's confirmation that a sketch is a want of its own.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CycleConfirmationWire {
    /// The reason of the proposal that was confirmed.
    pub reason: String,
    pub at: String,
}

/// One earlier version of a sketch, whole.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CycleSketchVersionWire {
    pub n: u32,
    pub at: String,
    /// The version's whole body, with its heading and `Source:` line taken
    /// off, as the sketch's own `text` is.
    pub text: String,
}

/// One turn of a session a sketch came from, with the words the user said
/// in it when they may be kept.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CycleSourceWire {
    pub session: String,
    pub turn: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub words: Option<String>,
}

/// One project's slice of the account-global aggregate changeset snapshot.
///
/// Carries the project's identity (`project_dir` — the absolute checkout root,
/// also the client's clickable-link base — plus `display_name` and
/// `workspace_key`) and, flattened alongside, the per-project
/// [`ChangesetSnapshot`] payload. When `no_repo` is true the project dir is not
/// inside a git working tree: the flattened snapshot fields are empty/zero and
/// the card renders an "Initialize git" affordance instead of changeset rows.
///
/// The flatten keeps the wire shape flat (Spec S06) — `workspace_key` comes
/// from the embedded snapshot, so it is not repeated here.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ProjectChangeset {
    /// Absolute checkout root; also the base for the card's clickable links.
    pub project_dir: String,
    /// Basename of `project_dir`, shown as the section title.
    pub display_name: String,
    /// True when `project_dir` is not inside a git working tree.
    pub no_repo: bool,
    /// The per-project changeset payload (branch header + changesets +
    /// unattributed), flattened so the wire shape stays flat. Empty/zero
    /// when `no_repo` is true.
    #[serde(flatten)]
    pub snapshot: ChangesetSnapshot,
    /// The maintained draft for this project's unattributed bucket (Spec
    /// S10), when one exists.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unattributed_draft: Option<ChangesetDraft>,
    /// Arcs that exist only as documents — no branch yet — sorted by name.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub document_arcs: Vec<DocumentArcEntry>,
    /// The repository's open cycles, most recently changed first; a cycle
    /// whose work is finished is left out. Listed only by
    /// the project that lists the repository's arcs, and omitted when empty.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub cycles: Vec<CycleWire>,
    /// The repository's most recent closed cycles, newest closed first, at
    /// most twenty, each whole in the shape an open cycle has. A list apart
    /// from `cycles`, so a surface that draws open cycles never meets one.
    /// A closed cycle holding no entry is not here. Listed by the project
    /// that lists `cycles`, and omitted when empty.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub closed_cycles: Vec<CycleWire>,
    /// How many closed cycles of the repository `closed_cycles` left out
    /// past its cap; omitted when none.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub closed_more: u32,
    /// The newest arc each open line landed in this repository, one per
    /// line, with no private line among them. Listed by the project that
    /// lists `cycles`, and omitted when empty.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub landed_arcs: Vec<LandedArcWire>,
    /// The repository's own open spikes, on no cycle, most recently changed
    /// first. Listed by the project that lists `cycles`, and omitted when
    /// empty.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub spikes: Vec<SpikeWire>,
    /// The repository's own checklists, on no cycle, the standing ones among
    /// them, most recently changed first. One that is finished or dropped is
    /// left out.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub checklists: Vec<ChecklistWire>,
}

/// The account-global aggregate changeset snapshot, delivered process-level on
/// the CHANGESET_ALL feed (0x24) — one frame carrying every open project.
///
/// Composed by the aggregate feed over the current `WorkspaceRegistry` entries
/// (one per open session card, plus the bootstrap project); mirrored in
/// `tugdeck/src/lib/changeset-types.ts` and guarded by the shared golden
/// fixture `tugdeck/src/__tests__/fixtures/workspaces-changeset-snapshot.golden.json`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WorkspacesChangesetSnapshot {
    /// One entry per open project, in registry-enumeration order.
    pub projects: Vec<ProjectChangeset>,
    /// True once any ledger statement in this process has hit database
    /// corruption — the deck must present claims as *unavailable*, never
    /// as an empty "no session claims these" result.
    #[serde(default)]
    pub ledger_degraded: bool,
}

/// A single-shot subscription-usage payload, delivered on the USAGE feed
/// (0x90) in response to a USAGE_QUERY (0x91).
///
/// Carries the verbatim text `claude -p "/usage"` prints — the same panel the
/// terminal shows (limit gauges, reset times, and the "what's contributing"
/// breakdown). The deck parses `text` into its graphical shape. `request_id`
/// echoes the query's correlation id; `ok` is false (with `error` set) when the
/// `claude` invocation failed or the user is logged out. `account` names the
/// login whose usage `text` is.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct UsageSnapshot {
    /// Correlation id echoed from the request.
    pub request_id: String,
    /// True when `claude -p "/usage"` exited successfully.
    pub ok: bool,
    /// Verbatim stdout of `claude -p "/usage"` (may be empty on failure).
    pub text: String,
    /// Human-readable failure reason when `ok` is false.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// The account `claude` was signed in as for this fetch; `None` when the
    /// auth probe reported no signed-in account.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account: Option<UsageAccount>,
}

/// The Claude account a [`UsageSnapshot`] was fetched as, from `claude auth
/// status --json` probed alongside the `/usage` run. Sessions and `/usage`
/// share one login (`~/.claude.json`, auth env vars scrubbed), so this is also
/// the account every session is running as.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct UsageAccount {
    /// The signed-in email address, when `claude` reports one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    /// The subscription tier (`max`, `pro`, …), when `claude` reports one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subscription_type: Option<String>,
}

/// A single scored result from fuzzy file matching.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScoredResult {
    /// Relative path for indexed queries; absolute path for off-board queries [D10].
    pub path: String,
    /// Fuzzy match score (higher = better). 0 for off-board results.
    pub score: i32,
    /// Byte-offset ranges `[start, end)` of matched characters for highlighting.
    /// Empty for off-board results.
    pub matches: Vec<(usize, usize)>,
    /// True when the entry is a directory. Directory paths also carry a
    /// trailing `/`, but this flag is the contract — clients must not
    /// parse the path shape.
    #[serde(default)]
    pub is_dir: bool,
}

/// File tree query response.
///
/// Delivered by the FILETREE feed (0x11) in response to a FILETREE_QUERY (0x12).
/// Contains the top-N scored results for the query.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileTreeSnapshot {
    /// Echo of the query that produced these results (for staleness detection).
    pub query: String,
    /// Top-N results sorted by descending score.
    pub results: Vec<ScoredResult>,
    /// True if the file index exceeded the 50,000 cap.
    pub truncated: bool,
}

// MARK: - Overview

/// Who wrote a Overview post. The channel has exactly three authors and no
/// mechanism for a fourth, so this is an enum rather than a string: an
/// unknown author is a parse failure at the edge instead of a row nobody
/// renders.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OverviewAuthor {
    /// The summarizer, posting digests of session work as it happens.
    Observer,
    /// The question-answering agent. Speaks only when spoken to.
    Operator,
    /// The human, asking through the card's composer.
    User,
}

impl OverviewAuthor {
    /// The wire/storage spelling — what the `author` column holds.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Observer => "observer",
            Self::Operator => "operator",
            Self::User => "user",
        }
    }

    /// Parse a stored/wire author. Unknown spellings are `None` rather than a
    /// default, so a drifted writer surfaces as a skipped row instead of a
    /// post silently attributed to the wrong voice.
    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "observer" => Some(Self::Observer),
            "operator" => Some(Self::Operator),
            "user" => Some(Self::User),
            _ => None,
        }
    }
}

/// What a ref points at. The card renders each kind as a different chip
/// action, so an unrecognized kind has no behavior to offer and is dropped
/// at parse rather than rendered inert.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OverviewRefKind {
    /// A session id — raises that Session card.
    Session,
    /// A repo-relative file path.
    File,
    /// A commit sha.
    Commit,
    /// A plan document under the roadmap.
    Plan,
    /// A brief document under the roadmap.
    Brief,
    /// An arc by name — reveals it on the Arcs card, where its join is offered.
    ///
    /// `overview_posts.refs` is stored JSON, so every ref written before the
    /// word moved spells `"dash"` and is read for life ([F19]). New ones
    /// serialize as `"arc"`.
    #[serde(alias = "dash")]
    Arc,
    /// A passage of the app's own help: `features`, `getting-started`, `recipes` or `glossary`, then
    /// `#<anchor>` naming a section or an entry — `glossary#split`. Opens the
    /// help card there. Validated against the bundled documents, never
    /// against the frames the model saw.
    Help,
}

impl OverviewRefKind {
    /// The wire/storage spelling — what the `refs` JSON holds, and what a
    /// diagnostic prints when it names the kind of a ref it kept or dropped.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Session => "session",
            Self::File => "file",
            Self::Commit => "commit",
            Self::Plan => "plan",
            Self::Brief => "brief",
            Self::Arc => "arc",
            Self::Help => "help",
        }
    }
}

/// One clickable provenance chip on a post.
///
/// `target` is carried verbatim from the model's envelope and is validated
/// against the buffered context before it is ever persisted — a path or sha
/// that never appeared in the frames the model was shown cannot be linked,
/// so it is dropped rather than rendered as a chip that goes nowhere.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OverviewRef {
    pub kind: OverviewRefKind,
    pub target: String,
}

/// One image a user attached to a question, as it rests after the question
/// was asked: a file on disk plus the media type it was decoded as.
///
/// The bytes do NOT live in the ledger. A downsampled screenshot is a
/// megabyte of base64, the channel is permanent history that nothing prunes,
/// and the deck already has a route that streams a file by absolute path
/// (`/api/fs/blob`, the viewer cards' own). So the row holds the path and the
/// bytes rest beside the ledger under `overview-attachments/`, which is also
/// what lets the same file be handed to the model as an image block without a
/// second copy.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OverviewAttachment {
    /// Absolute path to the stored image.
    pub path: String,
    /// The media type the deck decoded it as — `image/png`, `image/jpeg`, …
    pub media_type: String,
}

/// One post on the Overview channel, as it travels on `FeedId::OVERVIEW` and
/// as the CONTROL tail read returns it.
///
/// `id` is the ledger rowid, absent on a transient post — an Operator error
/// that is broadcast so the card can stop waiting but never written to the
/// ledger, because an infrastructure hiccup is not history. `request_id` is
/// present only on an Operator post answering a specific question, and is
/// what the card matches to clear its pending state.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OverviewPost {
    /// Ledger rowid. `None` on a transient post ([P08]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<i64>,
    pub at_ms: i64,
    pub author: OverviewAuthor,
    /// The session a Observer digest narrates. `None` for Operator answers
    /// and user questions, which belong to the channel rather than a session.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    /// Which structural moment woke the Observer. `None` for the other authors.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wake_reason: Option<String>,
    pub body: String,
    #[serde(default)]
    pub refs: Vec<OverviewRef>,
    /// How long the agent turn that wrote this post took, in milliseconds.
    ///
    /// The post's own cost, the way a session turn's elapsed is that turn's:
    /// clocked around the agent run by whoever ran it, not derived afterwards
    /// from two timestamps. `None` on a post no agent wrote (a user's
    /// question) and on rows written before the column existed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub elapsed_ms: Option<i64>,
    /// The project directory the post's refs are spelled relative to — the
    /// narrated session's for a Observer post, the bootstrap workspace's for
    /// an Operator answer (its verbs' own default repo). A ref target is a
    /// verbatim quote from session activity, so this is the only root it can
    /// honestly resolve against; the deck stats/indexes under it before a
    /// chip becomes clickable. `None` on a user's question (no refs to
    /// resolve) and on rows written before the column existed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_dir: Option<String>,
    /// Images the user attached to this question, in the order they were
    /// composed. Empty on every post nobody attached anything to, which is
    /// every post the Observer and the Operator write.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub attachments: Vec<OverviewAttachment>,
    /// Correlation id, on an Operator post answering a question.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
    /// True on a broadcast-but-never-persisted post. Defaults false so a
    /// persisted row deserializes without carrying the flag.
    #[serde(default, skip_serializing_if = "is_false")]
    pub transient: bool,
}

/// The per-turn **current line** for one session, as it travels on
/// `FeedId::OVERVIEW` beside the posts.
///
/// Two sentences describe a session and they want opposite cadences. The
/// synopsis is the through-line — what the session is FOR — and it holds
/// across a turn on purpose, so a list of sessions can be scanned. This is the
/// other one: what the session is on in THIS turn, written or revised on any
/// wake while a turn is in flight, and true only for as long as that turn
/// lasts.
///
/// So it is not a post and it is not a ledger column. It travels on the
/// channel because that is the wire the Observer already writes on, tagged so
/// a reader that only knows about posts skips it rather than mangling it; and
/// it is held in memory on the deck and cleared when the turn ends, because a
/// fact about a turn in flight has nothing to restore after a restart.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename = "session_current")]
pub struct SessionCurrentLine {
    /// The session the line is about — the same id an Observer post carries.
    pub session_id: String,
    /// When the wake that wrote it answered.
    pub at_ms: i64,
    /// The line itself, already through the synopsis register: no quotes, no
    /// leading article, no terminal period, clipped to `MAX_SYNOPSIS_CHARS`.
    /// Never empty — a line that normalized to nothing is not broadcast at
    /// all, since the one that stands is better than none.
    pub current: String,
}

fn is_false(value: &bool) -> bool {
    !*value
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The current line is tagged on the wire, because it shares a feed with
    /// the posts and a reader has to be able to tell them apart. The tag is
    /// what makes a post-only reader skip it instead of mangling it, so it is
    /// pinned here rather than left to the derive's default.
    #[test]
    fn the_current_line_carries_its_tag_and_a_post_is_not_one() {
        let line = SessionCurrentLine {
            session_id: "s1".to_string(),
            at_ms: 1_700_000_000_000,
            current: "Chase the wedge in the download resume path".to_string(),
        };
        let json = serde_json::to_value(&line).expect("serializes");
        assert_eq!(json["kind"], "session_current");
        assert_eq!(
            serde_json::from_value::<SessionCurrentLine>(json).expect("round-trips"),
            line,
        );

        // The two shapes are mutually unreadable, which is the whole contract:
        // an untagged post is not a current line, and a current line has none
        // of a post's required fields.
        let post = serde_json::json!({
            "at_ms": 1_700_000_000_000i64,
            "author": "observer",
            "body": "Vendored the light faces.",
        });
        assert!(serde_json::from_value::<SessionCurrentLine>(post).is_err());
        assert!(
            serde_json::from_value::<OverviewPost>(
                serde_json::to_value(&line).expect("serializes")
            )
            .is_err()
        );
    }

    /// Every author and ref kind round-trips through its wire spelling, and
    /// an unknown one is `None` rather than a default — a drifted writer has
    /// to surface as a skipped row, never as a post in the wrong voice.
    #[test]
    fn every_overview_author_and_ref_kind_round_trips_its_spelling() {
        for author in [
            OverviewAuthor::Observer,
            OverviewAuthor::Operator,
            OverviewAuthor::User,
        ] {
            assert_eq!(OverviewAuthor::parse(author.as_str()), Some(author));
        }
        assert_eq!(OverviewAuthor::parse("User"), None);
        assert_eq!(OverviewAuthor::parse("wire"), None);

        for kind in [
            OverviewRefKind::Session,
            OverviewRefKind::File,
            OverviewRefKind::Commit,
            OverviewRefKind::Plan,
            OverviewRefKind::Brief,
            OverviewRefKind::Arc,
            OverviewRefKind::Help,
        ] {
            let json = serde_json::to_string(&kind).unwrap();
            assert_eq!(json, format!("\"{}\"", kind.as_str()));
            assert_eq!(
                serde_json::from_str::<OverviewRefKind>(&json).unwrap(),
                kind
            );
        }
        assert!(serde_json::from_str::<OverviewRefKind>("\"portent\"").is_err());

        // Read for life ([F19]): `overview_posts.refs` is stored JSON, so a
        // ref written before the word moved still resolves to the arc kind —
        // while a new one is written as `"arc"`.
        assert_eq!(
            serde_json::from_str::<OverviewRefKind>("\"arc\"").unwrap(),
            OverviewRefKind::Arc
        );
        assert_eq!(
            serde_json::to_string(&OverviewRefKind::Arc).unwrap(),
            "\"arc\""
        );
    }

    #[test]
    fn test_fsevent_created_json() {
        let event = FsEvent::Created {
            path: "src/main.rs".to_string(),
        };
        let json = serde_json::to_string(&event).unwrap();
        assert_eq!(json, r#"{"kind":"Created","path":"src/main.rs"}"#);
    }

    #[test]
    fn test_fsevent_modified_json() {
        let event = FsEvent::Modified {
            path: "src/lib.rs".to_string(),
        };
        let json = serde_json::to_string(&event).unwrap();
        assert_eq!(json, r#"{"kind":"Modified","path":"src/lib.rs"}"#);
    }

    #[test]
    fn test_fsevent_removed_json() {
        let event = FsEvent::Removed {
            path: "old_file.rs".to_string(),
        };
        let json = serde_json::to_string(&event).unwrap();
        assert_eq!(json, r#"{"kind":"Removed","path":"old_file.rs"}"#);
    }

    #[test]
    fn test_fsevent_renamed_json() {
        let event = FsEvent::Renamed {
            from: "old.rs".to_string(),
            to: "new.rs".to_string(),
        };
        let json = serde_json::to_string(&event).unwrap();
        assert!(json.contains(r#""kind":"Renamed""#));
        assert!(json.contains(r#""from":"old.rs""#));
        assert!(json.contains(r#""to":"new.rs""#));
    }

    #[test]
    fn test_fsevent_round_trip() {
        let events = vec![
            FsEvent::Created {
                path: "test.rs".to_string(),
            },
            FsEvent::Modified {
                path: "src/main.rs".to_string(),
            },
            FsEvent::Removed {
                path: "old.rs".to_string(),
            },
            FsEvent::Renamed {
                from: "a.rs".to_string(),
                to: "b.rs".to_string(),
            },
        ];

        for event in events {
            let json = serde_json::to_string(&event).unwrap();
            let decoded: FsEvent = serde_json::from_str(&json).unwrap();
            let json2 = serde_json::to_string(&decoded).unwrap();
            assert_eq!(json, json2);
        }
    }

    #[test]
    fn test_git_diff_file_status_lowercase() {
        assert_eq!(
            serde_json::to_string(&GitDiffFileStatus::Added).unwrap(),
            r#""added""#
        );
        assert_eq!(
            serde_json::to_string(&GitDiffFileStatus::Modified).unwrap(),
            r#""modified""#
        );
        assert_eq!(
            serde_json::to_string(&GitDiffFileStatus::Deleted).unwrap(),
            r#""deleted""#
        );
        assert_eq!(
            serde_json::to_string(&GitDiffFileStatus::Renamed).unwrap(),
            r#""renamed""#
        );
    }

    #[test]
    fn test_git_diff_file_omits_old_path_when_absent() {
        let file = GitDiffFile {
            path: "src/main.rs".to_string(),
            old_path: None,
            status: GitDiffFileStatus::Modified,
            added: 3,
            removed: 1,
            binary: false,
            unified: "@@ -1 +1,3 @@\n a\n+b\n+c\n".to_string(),
            hunks: Vec::new(),
            too_large: false,
        };
        let json = serde_json::to_string(&file).unwrap();
        assert!(
            !json.contains("old_path"),
            "absent old_path must be omitted"
        );
        assert!(
            !json.contains("hunks"),
            "an empty hunk list must be omitted"
        );
        assert!(
            !json.contains("too_large"),
            "a file with its diff must carry no mark"
        );
        let decoded: GitDiffFile = serde_json::from_str(&json).unwrap();
        assert_eq!(file, decoded);
    }

    #[test]
    fn test_git_diff_snapshot_round_trip() {
        let snapshot = GitDiffSnapshot {
            request_id: "req-1".to_string(),
            workspace_key: "/work/repo".to_string(),
            base: "HEAD".to_string(),
            no_repo: false,
            file_count: 2,
            total_added: 12,
            total_removed: 3,
            files: vec![
                GitDiffFile {
                    path: "renamed.rs".to_string(),
                    old_path: Some("old.rs".to_string()),
                    status: GitDiffFileStatus::Renamed,
                    added: 2,
                    removed: 1,
                    binary: false,
                    unified: "diff --git a/old.rs b/renamed.rs\n".to_string(),
                    hunks: vec!["a1b2c3d4e5f60718".to_string()],
                    too_large: false,
                },
                GitDiffFile {
                    path: "img.png".to_string(),
                    old_path: None,
                    status: GitDiffFileStatus::Modified,
                    added: 0,
                    removed: 0,
                    binary: true,
                    unified: "Binary files a/img.png and b/img.png differ\n".to_string(),
                    hunks: Vec::new(),
                    too_large: true,
                },
            ],
        };
        let json = serde_json::to_string(&snapshot).unwrap();
        let decoded: GitDiffSnapshot = serde_json::from_str(&json).unwrap();
        assert_eq!(snapshot, decoded);
    }

    #[test]
    fn test_git_log_snapshot_round_trip() {
        let snapshot = GitLogSnapshot {
            request_id: "gl-1".to_string(),
            workspace_key: "/work/repo".to_string(),
            branch: "main".to_string(),
            no_repo: false,
            offset: 20,
            has_more: true,
            commits: vec![
                GitLogCommit {
                    sha: "0123456789abcdef0123456789abcdef01234567".to_string(),
                    subject: "add feature".to_string(),
                    body: "A longer explanation\nover two lines.".to_string(),
                    author: "Ada Lovelace".to_string(),
                    date: "2026-07-15".to_string(),
                    committer: "Ada Lovelace".to_string(),
                    committer_email: "ada@example.com".to_string(),
                    committer_date: "2026-07-15T09:30:00-07:00".to_string(),
                    tug_arc: Some("tugarc/feature onto main".to_string()),
                    tug_session: Some("stocky-pixie (f6e43925)".to_string()),
                    tug_session_id: Some("f6e43925-1a2b-4c3d-8e9f-0a1b2c3d4e5f".to_string()),
                    tags: vec!["v1.0".to_string(), "release".to_string()],
                    files: vec!["src/lib.rs".to_string(), "src/main.rs".to_string()],
                },
                GitLogCommit {
                    sha: "89abcdef0123456789abcdef0123456789abcdef".to_string(),
                    subject: "initial".to_string(),
                    body: String::new(),
                    author: "Grace Hopper".to_string(),
                    date: "2026-07-14".to_string(),
                    committer: "Grace Hopper".to_string(),
                    committer_email: "grace@example.com".to_string(),
                    committer_date: "2026-07-14T12:00:00-07:00".to_string(),
                    tug_arc: None,
                    tug_session: None,
                    tug_session_id: None,
                    tags: Vec::new(),
                    files: Vec::new(),
                },
            ],
        };
        let json = serde_json::to_string(&snapshot).unwrap();
        let decoded: GitLogSnapshot = serde_json::from_str(&json).unwrap();
        assert_eq!(snapshot, decoded);
    }

    #[test]
    fn test_git_commit_files_snapshot_round_trip() {
        let snapshot = GitCommitFilesSnapshot {
            request_id: "gcf-1".to_string(),
            workspace_key: "/work/repo".to_string(),
            sha: "01234567".to_string(),
            full_sha: "0123456789abcdef0123456789abcdef01234567".to_string(),
            root: "/work/other".to_string(),
            no_repo: false,
            subject: "overview(ref-annotation): summarize commits on hover".to_string(),
            body: "The hover card reads the commit's own record.\n\nTug-Session: ken (1a2b3c4d)"
                .to_string(),
            author: "Ken Kocienda".to_string(),
            author_email: "kocienda@pobox.com".to_string(),
            date: "2026-08-12".to_string(),
            author_date: "2026-08-12T09:31:04-07:00".to_string(),
            files: vec![
                GitCommitFile {
                    path: "src/lib.rs".to_string(),
                    status: "modified".to_string(),
                    added: 16,
                    removed: 1,
                },
                GitCommitFile {
                    path: "assets/logo.png".to_string(),
                    status: "created".to_string(),
                    added: 0,
                    removed: 0,
                },
            ],
        };
        let json = serde_json::to_string(&snapshot).unwrap();
        let decoded: GitCommitFilesSnapshot = serde_json::from_str(&json).unwrap();
        assert_eq!(snapshot, decoded);
    }

    #[test]
    fn test_git_head_signal_round_trip() {
        let sig = GitHeadSignal {
            workspace_key: "/work/repo".to_string(),
            head: "0123456789abcdef0123456789abcdef01234567".to_string(),
        };
        let json = serde_json::to_string(&sig).unwrap();
        let decoded: GitHeadSignal = serde_json::from_str(&json).unwrap();
        assert_eq!(sig, decoded);
    }

    #[test]
    fn test_git_log_snapshot_no_repo_defaults() {
        // A payload with no `no_repo` / paging fields decodes to the first
        // page of a non-repo: nothing skipped, nothing more to ask for.
        let json = r#"{"request_id":"gl-2","workspace_key":"ws","branch":"","commits":[]}"#;
        let decoded: GitLogSnapshot = serde_json::from_str(json).unwrap();
        assert!(!decoded.no_repo);
        assert_eq!(decoded.offset, 0);
        assert!(!decoded.has_more);
        assert!(decoded.commits.is_empty());
    }

    #[test]
    fn test_git_log_commit_files_default_to_empty() {
        // A commit record with no `files` key decodes to an empty roster.
        let json = r#"{"sha":"abc","subject":"s","author":"a","date":"2026-07-24"}"#;
        let decoded: GitLogCommit = serde_json::from_str(json).unwrap();
        assert!(decoded.files.is_empty());
    }

    #[test]
    fn test_git_status_json_round_trip() {
        let status = GitStatus {
            branch: "main".to_string(),
            ahead: 2,
            behind: 1,
            staged: vec![
                FileStatus {
                    path: "src/main.rs".to_string(),
                    status: "M".to_string(),
                },
                FileStatus {
                    path: "src/lib.rs".to_string(),
                    status: "A".to_string(),
                },
            ],
            unstaged: vec![FileStatus {
                path: "README.md".to_string(),
                status: "M".to_string(),
            }],
            untracked: vec!["temp.txt".to_string()],
            head_sha: "abc123".to_string(),
            head_message: "Initial commit".to_string(),
        };

        let json = serde_json::to_string(&status).unwrap();
        let decoded: GitStatus = serde_json::from_str(&json).unwrap();
        assert_eq!(status, decoded);
    }

    #[test]
    fn test_git_status_partial_eq_equal() {
        let status1 = GitStatus {
            branch: "main".to_string(),
            ahead: 0,
            behind: 0,
            staged: vec![],
            unstaged: vec![],
            untracked: vec![],
            head_sha: "abc".to_string(),
            head_message: "test".to_string(),
        };

        let status2 = GitStatus {
            branch: "main".to_string(),
            ahead: 0,
            behind: 0,
            staged: vec![],
            unstaged: vec![],
            untracked: vec![],
            head_sha: "abc".to_string(),
            head_message: "test".to_string(),
        };

        assert_eq!(status1, status2);
    }

    #[test]
    fn test_git_status_partial_eq_different() {
        let status1 = GitStatus {
            branch: "main".to_string(),
            ahead: 0,
            behind: 0,
            staged: vec![],
            unstaged: vec![],
            untracked: vec![],
            head_sha: "abc".to_string(),
            head_message: "test".to_string(),
        };

        let status2 = GitStatus {
            branch: "develop".to_string(),
            ahead: 1,
            behind: 0,
            staged: vec![],
            unstaged: vec![],
            untracked: vec![],
            head_sha: "def".to_string(),
            head_message: "different".to_string(),
        };

        assert_ne!(status1, status2);
    }

    #[test]
    fn test_file_status_json_round_trip() {
        let file_status = FileStatus {
            path: "src/main.rs".to_string(),
            status: "M".to_string(),
        };

        let json = serde_json::to_string(&file_status).unwrap();
        let decoded: FileStatus = serde_json::from_str(&json).unwrap();
        assert_eq!(file_status, decoded);
    }

    #[test]
    fn test_golden_fsevent_created() {
        let event = FsEvent::Created {
            path: "src/main.rs".to_string(),
        };
        let json = serde_json::to_string(&event).unwrap();
        assert_eq!(json, r#"{"kind":"Created","path":"src/main.rs"}"#);
    }

    #[test]
    fn test_golden_fsevent_renamed() {
        let event = FsEvent::Renamed {
            from: "old.rs".to_string(),
            to: "new.rs".to_string(),
        };
        let json = serde_json::to_string(&event).unwrap();
        assert_eq!(json, r#"{"kind":"Renamed","from":"old.rs","to":"new.rs"}"#);
    }

    /// The shared wire-contract fixture, also validated by the tugdeck bun
    /// test suite — drift on either side of the mirror fails one of the two.
    const CHANGESET_GOLDEN: &str = include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../tugdeck/src/__tests__/fixtures/changeset-snapshot.golden.json"
    ));

    #[test]
    fn test_changeset_snapshot_golden_fixture() {
        let snapshot: ChangesetSnapshot = serde_json::from_str(CHANGESET_GOLDEN).unwrap();
        assert_eq!(snapshot.branch, "main");
        assert_eq!(snapshot.ahead, 2);
        assert_eq!(snapshot.changesets.len(), 2);
        assert_eq!(snapshot.unattributed.len(), 1);
        // An older sender's orphan carries no reason and reads as closed; an
        // elsewhere orphan names the repo its owner is rooted on.
        assert_eq!(snapshot.orphaned.len(), 2);
        assert_eq!(snapshot.orphaned[0].reason, OrphanReason::Closed);
        assert_eq!(snapshot.orphaned[0].prior_owner_project, None);
        assert_eq!(snapshot.orphaned[1].reason, OrphanReason::Elsewhere);
        assert_eq!(
            snapshot.orphaned[1].prior_owner_project.as_deref(),
            Some("/Users/dev/src/vids")
        );

        match &snapshot.changesets[0] {
            ChangesetEntry::Session {
                owner_id,
                live,
                files,
                ..
            } => {
                assert!(owner_id.starts_with("sess-"));
                assert!(live);
                assert_eq!(files.len(), 2);
                assert!(files[1].shared);
            }
            other => panic!("expected session entry, got {other:?}"),
        }
        match &snapshot.changesets[1] {
            ChangesetEntry::Arc {
                owner_id,
                base,
                rounds,
                worktree_dirty,
                files,
                join,
                restamp,
                ..
            } => {
                // The owner key is opaque payload rather than a tag, and this
                // fixture is shared byte-for-byte with the tugdeck bun suite,
                // so both sides read the same string or one of them fails.
                // The retired `tugdash/` spelling is exercised where it is
                // actually read — `session_ledger.rs`'s migration tests.
                assert_eq!(owner_id, "tugarc/fix-join");
                assert_eq!(base, "main");
                assert_eq!(*rounds, 3);
                assert!(!worktree_dirty);
                assert_eq!(files.len(), 1);
                // The join block is the same bytes the tugdeck suite reads off
                // this fixture — drift on either side of the mirror fails one
                // of the two.
                let join = join.as_ref().expect("the fixture's join block");
                assert_eq!(join.phase, "conflicted");
                assert_eq!(
                    join.conflicts,
                    vec!["tugrust/crates/tugtool/src/commands/arc.rs".to_string()]
                );
                // The re-audit's fact, read by both sides of the mirror.
                let restamp = restamp.as_ref().expect("the fixture's restamp block");
                assert_eq!(
                    restamp.run_id.as_deref(),
                    Some("0f3c1e5a9b7d4e21a8c6f0b2d4e6a8c0")
                );
                assert_eq!(restamp.phase.as_deref(), Some("verifying"));
                assert_eq!(
                    restamp.trigger.as_ref().and_then(|t| t.arc.as_deref()),
                    Some("content-lid-wave")
                );
                assert_eq!(restamp.surfaces.len(), 3);
                assert_eq!(restamp.surfaces[0].name, "rust");
                assert_eq!(restamp.surfaces[0].ms, Some(30782));
                assert_eq!(restamp.surfaces[1].status, "running");
                assert_eq!(restamp.last_run_id.as_deref(), Some("7b2d"));
            }
            other => panic!("expected arc entry, got {other:?}"),
        }
    }

    #[test]
    fn test_changeset_snapshot_round_trip() {
        let snapshot: ChangesetSnapshot = serde_json::from_str(CHANGESET_GOLDEN).unwrap();
        let json = serde_json::to_string(&snapshot).unwrap();
        let decoded: ChangesetSnapshot = serde_json::from_str(&json).unwrap();
        assert_eq!(snapshot, decoded);
    }

    #[test]
    fn test_changeset_entry_kind_tags() {
        let session = ChangesetEntry::Session {
            owner_id: "sess-1".to_string(),
            line_id: None,
            display_name: "s".to_string(),
            live: false,
            files: vec![],
            draft: None,
        };
        let json = serde_json::to_string(&session).unwrap();
        assert!(json.contains(r#""kind":"session""#));
        // An absent draft is skipped on the wire.
        assert!(!json.contains("draft"));

        let arc = ChangesetEntry::Arc {
            owner_id: "tugarc/x#1723500000000-a1b2c3".to_string(),
            display_name: "x".to_string(),
            branch: Some("tugarc/x".to_string()),
            arc_kind: None,
            stage: Some("working".to_string()),
            task_list: false,
            bound_session: Some("sess-1".to_string()),
            bound_callsign: Some("odd-kiln".to_string()),
            holders_busy: false,
            step_current: None,
            step_total: None,
            run_position: None,
            run_length: None,
            run_complete: false,
            step_title: None,
            last_activity: None,
            documents: ArcDocuments::default(),
            review: None,
            steps: vec![],
            timeline: None,
            base: "main".to_string(),
            rounds: 0,
            worktree: "/repo/.tug/worktrees/tugdash__x".to_string(),
            worktree_dirty: true,
            files: vec![],
            round_subjects: vec![],
            draft: Some(ChangesetDraft {
                fingerprint: "fp".to_string(),
                message: "Do the thing".to_string(),
                updated_at: 5,
                edited: false,
                selection: None,
            }),
            base_ahead: 0,
            base_overlap: vec![],
            last_replay: None,
            fit: None,
            red_checks: Vec::new(),
            replay_conflict_paths: vec![],
            restamp: None,
            audit_staleness: None,
            join: None,
            arc: None,
        };
        let json = serde_json::to_string(&arc).unwrap();
        assert!(json.contains(r#""kind":"arc""#));
        // An arc with nothing to say about joining spends no bytes on it.
        assert!(!json.contains("\"join\""));
        // A current arc spends no wire bytes on its divergence fields.
        assert!(!json.contains("base_ahead"));
        assert!(!json.contains("base_overlap"));
        // A present draft rides the wire.
        assert!(json.contains(r#""message":"Do the thing""#));
        // The identity is the owner key; the ref travels separately ([P09]).
        assert!(json.contains(r#""owner_id":"tugarc/x#1723500000000-a1b2c3""#));
        assert!(json.contains(r#""branch":"tugarc/x""#));
        assert!(json.contains(r#""stage":"working""#));
        assert!(json.contains(r#""bound_session":"sess-1""#));
        // Phase 3's slots stay off the wire while they are empty — the run's
        // counters with them, so an undeclared run costs nothing to say.
        assert!(!json.contains("step_current"));
        assert!(!json.contains("run_position"));
        assert!(!json.contains("run_length"));
        assert!(!json.contains("run_complete"));
        // …and so do the plan path and its review state, which most arcs
        // never record. Absence is "nothing to say" on both.
        assert!(!json.contains("plan_path"));
        assert!(!json.contains("review"));
        // An arc whose generation has logged nothing has no date to send.
        assert!(!json.contains("last_activity"));
        // An arc not stopped on its question counts no red checks.
        assert!(!json.contains("red_checks"));
        // A pre-kind arc spends no bytes saying so — absence is "the record
        // does not say", and the deck reads it as exactly that.
        assert!(!json.contains("arc_kind"));

        // An asked arc's reds ride the wire, for the line toward its join.
        let mut asked = arc.clone();
        if let ChangesetEntry::Arc { red_checks, .. } = &mut asked {
            *red_checks = vec!["just ci".to_string()];
        }
        assert!(
            serde_json::to_string(&asked)
                .unwrap()
                .contains(r#""red_checks":["just ci"]"#)
        );

        // And one that has been touched sends when.
        let mut dated = arc;
        if let ChangesetEntry::Arc { last_activity, .. } = &mut dated {
            *last_activity = Some("2026-08-14T12:00:00Z".to_string());
        }
        assert!(
            serde_json::to_string(&dated)
                .unwrap()
                .contains(r#""last_activity":"2026-08-14T12:00:00Z""#)
        );

        // A recorded kind rides as `arc_kind`, and the variant tag `kind`
        // still reads `"arc"` beside it ([F07]) — the two names are one
        // collision apart and this is what proves they did not collide.
        let mut planned = dated;
        if let ChangesetEntry::Arc { arc_kind, .. } = &mut planned {
            *arc_kind = Some("planned".to_string());
        }
        let planned_json = serde_json::to_string(&planned).unwrap();
        assert!(planned_json.contains(r#""arc_kind":"planned""#));
        assert!(planned_json.contains(r#""kind":"arc""#));

        // An older sender's entry — no new fields at all — still decodes.
        let legacy = r#"{"kind":"arc","owner_id":"tugarc/y","display_name":"y",
            "base":"main","rounds":0,"worktree":".tug/worktrees/y",
            "worktree_dirty":false,"files":[]}"#;
        let decoded: ChangesetEntry = serde_json::from_str(legacy).unwrap();
        match decoded {
            ChangesetEntry::Arc {
                owner_id,
                branch,
                stage,
                bound_session,
                ..
            } => {
                assert_eq!(owner_id, "tugarc/y");
                assert!(branch.is_none() && stage.is_none());
                assert!(bound_session.is_none());
            }
            _ => panic!("expected an arc entry"),
        }
    }

    /// The draft's selection is opaque: every key the client wrote survives
    /// a round trip through the Rust type, including ones no Rust type
    /// names. A typed projection here would silently delete them — which is
    /// how the hunk elections were written to the ledger and then dropped on
    /// the way back out.
    #[test]
    fn test_changeset_draft_selection_survives_unknown_keys() {
        let stored = r#"{"include":["a.rs"],"exclude":["b.rs"],"hunks":{"f.txt":["abc123"]}}"#;
        let draft = ChangesetDraft {
            fingerprint: "fp".to_string(),
            message: "m".to_string(),
            updated_at: 1,
            edited: false,
            selection: Some(serde_json::from_str(stored).unwrap()),
        };

        let round_tripped: ChangesetDraft =
            serde_json::from_str(&serde_json::to_string(&draft).unwrap()).unwrap();
        let selection = round_tripped.selection.expect("selection rides the wire");

        assert_eq!(selection["include"], serde_json::json!(["a.rs"]));
        assert_eq!(selection["exclude"], serde_json::json!(["b.rs"]));
        assert_eq!(
            selection["hunks"],
            serde_json::json!({"f.txt": ["abc123"]}),
            "a key the Rust side does not name must still round-trip"
        );
    }

    #[test]
    fn test_changeset_snapshot_workspace_key_defaults_empty() {
        let json = r#"{"branch":"main","ahead":0,"behind":0,"head_sha":"","head_message":"","changesets":[],"unattributed":[]}"#;
        let snapshot: ChangesetSnapshot = serde_json::from_str(json).unwrap();
        assert_eq!(snapshot.workspace_key, "");
    }

    /// The shared aggregate wire-contract fixture, also validated by the
    /// tugdeck bun suite — drift on either side of the mirror fails one.
    const WORKSPACES_CHANGESET_GOLDEN: &str = include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../tugdeck/src/__tests__/fixtures/workspaces-changeset-snapshot.golden.json"
    ));

    #[test]
    fn test_workspaces_changeset_snapshot_golden_fixture() {
        let snapshot: WorkspacesChangesetSnapshot =
            serde_json::from_str(WORKSPACES_CHANGESET_GOLDEN).unwrap();
        assert_eq!(snapshot.projects.len(), 2);

        let repo = &snapshot.projects[0];
        assert_eq!(repo.display_name, "tugtool");
        assert!(!repo.no_repo);
        // Flattened snapshot fields decode onto the embedded ChangesetSnapshot.
        assert_eq!(repo.snapshot.branch, "main");
        assert_eq!(repo.snapshot.workspace_key, "a1b2c3d4e5f60718");
        assert_eq!(repo.snapshot.changesets.len(), 2);
        assert_eq!(repo.snapshot.unattributed.len(), 1);
        assert_eq!(repo.snapshot.orphaned.len(), 1);
        assert_eq!(repo.snapshot.orphaned[0].path, "docs/orphan.md");
        assert_eq!(repo.snapshot.orphaned[0].prior_owner_name, "ghost work");

        let non_repo = &snapshot.projects[1];
        assert_eq!(non_repo.display_name, "scratchpad");
        assert!(non_repo.no_repo);
        assert_eq!(non_repo.snapshot.branch, "");
        assert!(non_repo.snapshot.changesets.is_empty());
        assert!(non_repo.snapshot.unattributed.is_empty());
    }

    #[test]
    fn test_workspaces_changeset_snapshot_round_trip() {
        let snapshot: WorkspacesChangesetSnapshot =
            serde_json::from_str(WORKSPACES_CHANGESET_GOLDEN).unwrap();
        let json = serde_json::to_string(&snapshot).unwrap();
        let decoded: WorkspacesChangesetSnapshot = serde_json::from_str(&json).unwrap();
        assert_eq!(snapshot, decoded);
    }

    #[test]
    fn test_project_changeset_flattens_snapshot_fields() {
        // The flatten keeps the wire shape flat: project identity and the
        // snapshot header sit at the same object level, workspace_key not
        // duplicated.
        let project = ProjectChangeset {
            project_dir: "/tmp/proj".to_string(),
            display_name: "proj".to_string(),
            no_repo: false,
            snapshot: ChangesetSnapshot {
                workspace_key: "deadbeef".to_string(),
                branch: "main".to_string(),
                ahead: 0,
                behind: 0,
                head_sha: "abc".to_string(),
                head_message: "msg".to_string(),
                changesets: vec![],
                unattributed: vec![],
                orphaned: vec![],
            },
            unattributed_draft: None,
            document_arcs: vec![],
            cycles: vec![],
            closed_cycles: vec![],
            landed_arcs: vec![],
            closed_more: 0,
            spikes: vec![],
            checklists: vec![],
        };
        let json = serde_json::to_string(&project).unwrap();
        assert!(json.contains(r#""project_dir":"/tmp/proj""#));
        assert!(json.contains(r#""workspace_key":"deadbeef""#));
        assert!(json.contains(r#""branch":"main""#));
        // Exactly one workspace_key in the flattened output.
        assert_eq!(json.matches("workspace_key").count(), 1);
        // A project with no document-only arc carries no `document_arcs`
        // key at all, so older readers see the payload they already understand.
        assert!(!json.contains("document_arcs"));
        assert!(!json.contains("cycles"), "no cycles, no key");
        assert!(
            !json.contains("closed_more"),
            "nothing past the cap, no key"
        );
        assert!(!json.contains("spikes") && !json.contains("checklists"));
    }

    #[test]
    fn test_project_changeset_carries_document_arcs() {
        let snapshot: WorkspacesChangesetSnapshot =
            serde_json::from_str(WORKSPACES_CHANGESET_GOLDEN).unwrap();
        let repo = &snapshot.projects[0];
        assert_eq!(repo.document_arcs.len(), 2);
        let first = &repo.document_arcs[0];
        assert_eq!(first.display_name, "arc-cockpit");
        // Absolute, and composed nowhere but the server ([D138]).
        assert_eq!(
            first.documents.plan.as_deref(),
            Some("/repo/.tug/arcs/arc-cockpit/plan.md")
        );
        assert_eq!(
            first.documents.brief_title.as_deref(),
            Some("The arc cockpit")
        );
        assert_eq!(first.review.as_deref(), Some("reviewed"));
        assert_eq!(first.step_total, 5);
        // Begun, not finished: the fraction's numerator and the gesture's
        // trigger are separate fields, so a row can read "1 of 5 done" while
        // two rows have been opened.
        assert_eq!((first.steps_done, first.steps_begun), (1, 2));
        // An arc whose devise stage has not run has a plan and no brief.
        let second = &repo.document_arcs[1];
        assert_eq!(second.review.as_deref(), Some("never-reviewed"));
        assert!(second.documents.brief.is_none());
        // The non-repo project has no arcs at all, so the key is absent and
        // decodes as empty rather than as missing data.
        assert!(snapshot.projects[1].document_arcs.is_empty());
    }

    /// The live arc carries its documents on the same object, absolute.
    #[test]
    fn test_arc_entry_carries_absolute_document_paths() {
        let snapshot: WorkspacesChangesetSnapshot =
            serde_json::from_str(WORKSPACES_CHANGESET_GOLDEN).unwrap();
        let documents = snapshot.projects[0]
            .snapshot
            .changesets
            .iter()
            .find_map(|entry| match entry {
                ChangesetEntry::Arc { documents, .. } => Some(documents),
                _ => None,
            })
            .expect("the golden carries one arc");
        assert_eq!(
            documents.plan.as_deref(),
            Some("/repo/.tug/arcs/fix-join/plan.md")
        );
        assert!(!documents.is_empty());
    }

    /// The golden's first cycle holds an entry in each state, a live binding
    /// on the running one, a sketch with an earlier version, and the keeper's
    /// acts and the user's corrections; its second holds a sketch that
    /// follows with a proposal waiting and one the user confirmed; the other
    /// project carries none.
    #[test]
    fn test_project_changeset_carries_cycles() {
        let snapshot: WorkspacesChangesetSnapshot =
            serde_json::from_str(WORKSPACES_CHANGESET_GOLDEN).unwrap();
        let cycles = &snapshot.projects[0].cycles;
        assert_eq!(cycles.len(), 2);

        let lineage = &cycles[1].sketches;
        assert!(lineage[0].follows.is_none() && lineage[0].proposal.is_none());
        assert_eq!(lineage[1].follows.as_deref(), Some("A"));
        let proposal = lineage[1].proposal.as_ref().expect("a waiting proposal");
        assert_eq!(proposal.by.as_deref(), Some("keeper"));
        assert!(lineage[2].follows.is_none() && lineage[2].proposal.is_none());
        assert!(lineage[2].confirmed.is_some());

        let cycle = &cycles[0];
        assert_eq!(cycle.id, "3f9a1c2e");
        assert_eq!(cycle.sketches[0].versions.len(), 1);
        assert_eq!(cycle.sketches[0].versions[0].n, 1);
        assert_eq!(
            cycle.acts[0].subject,
            Some(CycleSubjectWire::Entry { n: 2 })
        );
        assert!(cycle.acts[0].id.is_some());
        assert!(cycle.acts[1].id.is_none() && cycle.acts[1].subject.is_none());
        assert_eq!(cycle.corrections.len(), 2);
        assert_eq!(
            cycle.corrections[0].subject,
            CycleSubjectWire::Sketch { letter: "A".into() }
        );
        assert_eq!(cycle.corrections[1].subject, CycleSubjectWire::Cycle);
        assert!(cycle.corrections[1].words.is_none());
        assert_eq!(cycle.landed, 1);
        let states: Vec<&str> = cycle.entries.iter().map(|e| e.state.as_str()).collect();
        assert_eq!(states, ["joined", "running", "ready", "waiting"]);

        let running = &cycle.entries[1];
        assert_eq!(
            running.owner_id.as_deref(),
            Some("tugarc/fix-join#1723500000000-a1b2c3")
        );
        assert_eq!(running.bound_callsign.as_deref(), Some("odd-kiln"));
        // The running entry's history, oldest first: an earlier session's
        // review, then the bound session's implement.
        assert_eq!(running.stages.len(), 2);
        assert_eq!(running.stages[0].model, None);
        assert_eq!(running.stages[1].model.as_deref(), Some("opus"));
        assert_eq!(
            running.arc.as_ref().map(|a| a.name.as_str()),
            Some("fix-join")
        );

        // An ended generation is no longer the one the arc record holds, so
        // it carries no stages and no live session.
        let joined = &cycle.entries[0];
        assert!(joined.owner_id.is_none() && joined.bound_session.is_none());
        assert!(joined.stages.is_empty());
        assert_eq!(joined.from, ["A"]);

        // An entry not yet tied to an arc, or whose brief is not on disk,
        // carries neither the link nor the absolute path.
        let waiting = &cycle.entries[3];
        assert!(waiting.arc.is_none() && waiting.brief_path.is_none());
        assert_eq!(waiting.waits, [2, 3]);

        assert_eq!(cycle.sketches[0].letter, "A");
        // A sketch's want is the opening paragraph of its text, and the
        // fields round-trip through the wire unchanged.
        let sketch = &cycle.sketches[0];
        let want = sketch.want.as_deref().expect("the golden sketch has words");
        assert!(sketch.text.as_deref().unwrap().starts_with(want));
        assert_eq!(
            serde_json::from_value::<CycleSketchWire>(serde_json::to_value(sketch).unwrap())
                .unwrap(),
            *sketch
        );
        // A sketch with no text on disk serializes neither field.
        let bare = CycleSketchWire {
            want: None,
            text: None,
            ..sketch.clone()
        };
        let json = serde_json::to_value(&bare).unwrap();
        assert!(json.get("want").is_none() && json.get("text").is_none());
        assert!(snapshot.projects[1].cycles.is_empty());
    }

    /// The golden's project has a question and a standing list of its own, on
    /// no cycle, and the project with neither carries neither key. An entry
    /// sent with no kind is a brief's.
    #[test]
    fn test_project_changeset_carries_its_own_spikes_and_checklists() {
        let snapshot: WorkspacesChangesetSnapshot =
            serde_json::from_str(WORKSPACES_CHANGESET_GOLDEN).unwrap();
        let project = &snapshot.projects[0];
        let spike = &project.spikes[0];
        assert_eq!((spike.effect.as_str(), spike.answer), ("informs", None));
        assert_eq!(spike.options[0].drops, [4]);
        let list = &project.checklists[0];
        assert_eq!(list.state, "standing");
        let can: Vec<bool> = list.items.iter().map(|i| i.can_check).collect();
        assert_eq!(can, [false, false, true]);
        assert_eq!(list.items[1].sketch.as_deref(), Some("0a1b2c3d"));
        let bare = &snapshot.projects[1];
        assert!(bare.spikes.is_empty() && bare.checklists.is_empty());
        assert_eq!(project.cycles[0].entries[0].kind, "arc");
    }

    #[test]
    fn an_arc_timeline_carries_its_history_and_omits_it_when_absent() {
        let timeline = ArcTimeline {
            typical_audit_ms: Some(1_182_000),
            history: Some(ArcTimelineHistory {
                mean_step_ms: Some(420_000),
                left_curve: vec![ArcTimelineCurvePoint { at: 0.0, left: 1.0 }],
                spread: vec![ArcTimelineSpreadBand {
                    done: 2,
                    lo: 0.8,
                    hi: 1.4,
                }],
                audit_fit: Some(ArcTimelineAuditFit {
                    a: 2.0,
                    b: 0.8,
                    n: 12,
                }),
            }),
            ..ArcTimeline::default()
        };
        let json = serde_json::to_value(&timeline).unwrap();
        assert_eq!(json["history"]["mean_step_ms"], 420_000);
        assert_eq!(json["history"]["spread"][0]["done"], 2);
        assert_eq!(
            serde_json::from_value::<ArcTimeline>(json).unwrap(),
            timeline
        );

        let bare = ArcTimeline::default();
        assert!(
            serde_json::to_value(&bare)
                .unwrap()
                .get("history")
                .is_none()
        );
    }
}
