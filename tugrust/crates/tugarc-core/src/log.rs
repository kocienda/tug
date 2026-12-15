//! Arc helpers — git-derived lightweight worktree work units.
//!
//! An arc *is* a git branch (`tugarc/<name>`) plus a worktree
//! (`.tug/worktrees/<name>`); its lifecycle and status derive from git, not
//! a database. This module holds the small shared helpers the `tugarc`
//! commands build on: name validation, default-branch detection, and the
//! append-only visibility log.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;
use tugcore::instance::Paths;
use tugtool_core::error::TugError;
use tugtool_core::paths::project_state_dir_at;
use tugtool_core::session::now_iso8601;

/// Round metadata passed via stdin to `tugarc commit`.
///
/// Git already records the commit; the one datum it lacks is the verbatim
/// instruction, which lands in the arc log. `summary` is retained for a richer
/// commit body. (The former `files_created` / `files_modified` fields were
/// dropped — git's own diff is the record.)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArcRoundMeta {
    pub instruction: Option<String>,
    pub summary: Option<String>,
}

/// Validate an arc name.
///
/// Names must:
/// - Match pattern: `^[a-z][a-z0-9-]*[a-z0-9]$`
/// - Be at least 2 characters
/// - Not be a reserved word: "discard", "release", "join", "status". `release`
///   stays reserved though its subcommand is gone: an arc named `release` would
///   collide with the historical terminal marker still on disk, and with a
///   decade of muscle memory, for no gain.
pub fn validate_arc_name(name: &str) -> Result<(), TugError> {
    // Reserved words check
    if name == "discard" || name == "release" || name == "join" || name == "status" {
        return Err(TugError::ArcNameInvalid {
            name: name.to_string(),
            reason: format!("'{}' is a reserved word", name),
        });
    }

    // Minimum length
    if name.len() < 2 {
        return Err(TugError::ArcNameInvalid {
            name: name.to_string(),
            reason: "name must be at least 2 characters".to_string(),
        });
    }

    // Pattern validation
    let chars: Vec<char> = name.chars().collect();

    // Must start with lowercase letter
    if !chars[0].is_ascii_lowercase() {
        return Err(TugError::ArcNameInvalid {
            name: name.to_string(),
            reason: "name must start with a lowercase letter".to_string(),
        });
    }

    // Must end with lowercase letter or digit
    if !chars[chars.len() - 1].is_ascii_lowercase() && !chars[chars.len() - 1].is_ascii_digit() {
        return Err(TugError::ArcNameInvalid {
            name: name.to_string(),
            reason: "name must end with a lowercase letter or digit".to_string(),
        });
    }

    // All characters must be lowercase letter, digit, or hyphen
    for ch in chars.iter() {
        if !ch.is_ascii_lowercase() && !ch.is_ascii_digit() && *ch != '-' {
            return Err(TugError::ArcNameInvalid {
                name: name.to_string(),
                reason: "name must contain only lowercase letters, digits, and hyphens".to_string(),
            });
        }
    }

    Ok(())
}

/// Detect the default branch using a four-step fallback chain.
///
/// 1. Try `git symbolic-ref refs/remotes/origin/HEAD` (extract branch name)
/// 2. If that fails: check if `main` exists locally
/// 3. If that fails: check if `master` exists locally
/// 4. If all fail: error with message listing available local branches
pub fn detect_default_branch(repo_root: &Path) -> Result<String, TugError> {
    // Step 1: Try origin/HEAD
    let output = tugcore::git_command()
        .arg("-C")
        .arg(repo_root)
        .arg("symbolic-ref")
        .arg("refs/remotes/origin/HEAD")
        .output();

    if let Ok(output) = output {
        if output.status.success() {
            let symref = String::from_utf8_lossy(&output.stdout);
            // Format is "refs/remotes/origin/<branch>"
            if let Some(branch) = symref.trim().strip_prefix("refs/remotes/origin/") {
                return Ok(branch.to_string());
            }
        }
    }

    // Step 2: Check if main exists
    let output = tugcore::git_command()
        .arg("-C")
        .arg(repo_root)
        .arg("rev-parse")
        .arg("--verify")
        .arg("main")
        .output();

    if let Ok(output) = output {
        if output.status.success() {
            return Ok("main".to_string());
        }
    }

    // Step 3: Check if master exists
    let output = tugcore::git_command()
        .arg("-C")
        .arg(repo_root)
        .arg("rev-parse")
        .arg("--verify")
        .arg("master")
        .output();

    if let Ok(output) = output {
        if output.status.success() {
            return Ok("master".to_string());
        }
    }

    // Step 4: Error with available branches
    let output = tugcore::git_command()
        .arg("-C")
        .arg(repo_root)
        .arg("branch")
        .arg("--format=%(refname:short)")
        .output()
        .map_err(|e| TugError::WorktreeCreationFailed {
            reason: format!("failed to list branches: {}", e),
        })?;

    let branches = String::from_utf8_lossy(&output.stdout);
    let branch_list: Vec<&str> = branches.lines().collect();

    Err(TugError::BaseBranchNotFound {
        branch: format!(
            "Could not detect default branch. Available local branches: {}",
            branch_list.join(", ")
        ),
    })
}

/// Append one record to the per-project arc log under [`project_state_dir`].
///
/// The log is a flat, append-only, greppable markdown file — the whole
/// visibility surface for arc activity. Each line is four space-separated
/// fields: `<iso8601>  <arc>  <marker>  <note>`, where `<marker>` is the short
/// commit hash for a commit round (or `discarded` for a discarded arc) and
/// `<note>` is the verbatim instruction (or the terminal action). The directory
/// is created on first write.
///
/// The line that opens an arc (`arc-start`) and every line that ends one
/// ([`is_terminal`]) also leave a line in the work log, so tugcast records
/// that the arc opened, joined or was discarded. Every arc opening, join and
/// discard writes through here, which is what makes this the one place to
/// say so. The work-log line is evidence and never fails the arc log write.
pub fn append_arc_log(
    paths: &Paths,
    repo_root: &Path,
    arc: &str,
    marker: &str,
    note: &str,
) -> Result<(), TugError> {
    append_arc_log_by(
        paths,
        repo_root,
        arc,
        marker,
        note,
        &crate::work_log::By::none(),
    )
}

/// [`append_arc_log`], naming `by` as the session that acted on the work-log
/// line an opening or an ending leaves. The follower records that line only
/// under a session it can tie to a public one, so an arc a private session
/// opened leaves no public fact.
pub fn append_arc_log_by(
    paths: &Paths,
    repo_root: &Path,
    arc: &str,
    marker: &str,
    note: &str,
    by: &crate::work_log::By,
) -> Result<(), TugError> {
    let terminal = is_terminal(marker, note);
    let started = if terminal {
        let log = fs::read_to_string(tugtool_core::paths::arc_log_path_at(paths, repo_root))
            .unwrap_or_default();
        generation_started_at(&log, arc)
    } else {
        None
    };
    let mut file = open_arc_log(paths, repo_root)?;
    let at = now_iso8601();
    write_arc_log_line_at(&mut file, &at, arc, marker, note)?;
    let line = if marker == "arc-start" {
        Some((
            crate::work_log::WorkKind::ArcOpened,
            Some(at),
            serde_json::json!({}),
        ))
    } else if terminal && (marker == "discarded" || marker == "released") {
        Some((
            crate::work_log::WorkKind::ArcDiscarded,
            started,
            serde_json::json!({}),
        ))
    } else if terminal {
        Some((
            crate::work_log::WorkKind::ArcJoined,
            started,
            serde_json::json!({ "sha": marker }),
        ))
    } else {
        None
    };
    if let Some((kind, created, detail)) = line {
        let object = crate::work_log::WorkObject::Arc {
            arc: arc.to_string(),
            created,
        };
        if let Err(e) = crate::work_log::append(paths, repo_root, kind, object, detail, by) {
            eprintln!("could not append {} to the work log: {e}", kind.as_str());
        }
    }
    Ok(())
}

/// The session a caller says acted, as the `By` an arc's work-log line
/// carries. Its privacy is the follower's to read from its own ledger.
pub fn acting(session: Option<&str>) -> crate::work_log::By {
    crate::work_log::By {
        session: session.filter(|s| !s.is_empty()).map(str::to_owned),
        ..crate::work_log::By::none()
    }
}

/// Open the project's arc log for appending, creating the file and its
/// directory if this is the first write.
///
/// Split out of [`append_arc_log`] so a caller that must move two records
/// together can do the part that fails — creating the directory, opening the
/// file — *before* it commits the other record, and then hold the handle. The
/// append itself, through a handle already open, is a single `write` on a file
/// opened `O_APPEND`: as close to "cannot fail for a reason you could have
/// foreseen" as a filesystem gets. See `ops::step_in`.
pub fn open_arc_log(paths: &Paths, repo_root: &Path) -> Result<std::fs::File, TugError> {
    refuse_unredirected_temp_repo(paths, repo_root);
    let path = tugtool_core::paths::arc_log_path_at(paths, repo_root);
    let dir = project_state_dir_at(paths, repo_root);
    fs::create_dir_all(&dir).map_err(TugError::Io)?;
    OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(TugError::Io)
}

/// Append one record through a handle [`open_arc_log`] returned.
///
/// The timestamp is stamped here rather than at open time, so a handle held
/// across some work still dates the line by when the line was written.
pub fn write_arc_log_line(
    file: &mut std::fs::File,
    arc: &str,
    marker: &str,
    note: &str,
) -> Result<(), TugError> {
    write_arc_log_line_at(file, &now_iso8601(), arc, marker, note)
}

/// [`write_arc_log_line`] with the line's timestamp given.
fn write_arc_log_line_at(
    file: &mut std::fs::File,
    at: &str,
    arc: &str,
    marker: &str,
    note: &str,
) -> Result<(), TugError> {
    let note = note.replace('\n', " ");
    let line = format!("{at}  {arc}  {marker}  {}\n", note.trim());
    file.write_all(line.as_bytes()).map_err(TugError::Io)
}

/// Whether writing project state for `repo_root` would land in the user's live
/// data directory when it should not: the repo sits under the OS temp directory
/// (so it is scratch by construction) and the data root is `live` — the user's
/// real one rather than a redirect.
///
/// Both paths are canonicalized before the comparison because macOS reports the
/// temp directory as `/var/folders/…` while a canonicalized repo root reads
/// `/private/var/folders/…`; comparing them raw never matches.
#[cfg(debug_assertions)]
fn temp_repo_without_redirect(repo_root: &Path, live: bool) -> bool {
    if !live {
        return false;
    }
    let resolve = |p: &Path| fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    resolve(repo_root).starts_with(resolve(&std::env::temp_dir()))
}

/// Panic rather than write arc state for a temp-directory repo into the user's
/// real data directory.
///
/// A test that builds a repo under `$TMPDIR` and runs arc ops against it
/// with live [`Paths`] writes its project state under the user's data root and
/// leaves one directory behind per run — hundreds accumulated before this
/// check existed. A unit test hands the engine `Paths::under` a scratch dir; a
/// binary invoked directly resolves its paths from `TUG_DATA_DIR`, which
/// `tugrust/.cargo/config.toml` sets for every cargo-driven process, so the
/// message names it.
///
/// Debug builds only: the shipping app never runs this check, and a user whose
/// real project genuinely lives under a temp path is not second-guessed.
#[cfg(debug_assertions)]
pub(crate) fn refuse_unredirected_temp_repo(paths: &Paths, repo_root: &Path) {
    assert!(
        !temp_repo_without_redirect(repo_root, paths.is_live()),
        "arc state for the temp-directory repo {} would be written to the live data \
         directory. Set {} to a scratch path before running arc ops against a \
         tempdir repo (cargo does this for every test process; a binary invoked \
         directly — from a shell test or an app-test — inherits nothing).",
        repo_root.display(),
        tugcore::instance::ENV_DATA_DIR,
    );
}

#[cfg(not(debug_assertions))]
pub(crate) fn refuse_unredirected_temp_repo(_paths: &Paths, _repo_root: &Path) {}

// --- declarations ----------------------------------------------------------

/// A stage an arc declared for itself in the arc log (Spec S01).
///
/// Git can see rounds, dirt, and a draft; it cannot see that a step is under
/// way or that a build was vetted. Those are declared, and the declaration
/// lives as one more line in the same append-only log ([P01]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ArcDeclaration {
    /// Step `current` of `total` is under way.
    Step { current: u32, total: u32 },
    /// The arc built and launched.
    Built,
    /// The arc's work passed an audit.
    Audited,
}

/// Which end of a step a declaration marks.
///
/// `Withdrawn` closes a step the run decided not to walk. It closes as a
/// `Done` does — a withdrawal is a step ending — and records no commit,
/// because none was made.
///
/// `Reset` and `Reopen` are the two ways a closed step comes back. They are
/// not ends at all, which is why the name of this type is now a half-truth
/// worth keeping: every variant is still one entry in the log's step
/// vocabulary, and the vocabulary is what a reader switches on.
///
/// - `Reset` parks a step: the row goes back to `pending`, the run un-advances,
///   and nothing about the step is claimed any more. This is what withdraw was
///   being pressed into meaning, and it is not what withdraw means.
/// - `Reopen` walks a `done` step back to `in progress` — the audit-rejected
///   case. It **un-arms the join** until the step re-closes, and the log line
///   is the whole of how [`read_declarations`] knows that.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StepPhase {
    Start,
    Done,
    Withdrawn,
    Reset,
    Reopen,
}

impl StepPhase {
    /// The log marker this phase writes.
    pub fn marker(self) -> &'static str {
        match self {
            StepPhase::Start => "step-start",
            StepPhase::Done => "step-done",
            StepPhase::Withdrawn => "step-withdrawn",
            StepPhase::Reset => "step-reset",
            StepPhase::Reopen => "step-reopen",
        }
    }

    /// Whether this phase leaves the step **open** — its work unfinished and
    /// the run not advanced past it.
    ///
    /// `Start` and `Reopen` open; `Done` and `Withdrawn` close; `Reset` does
    /// neither, and is the one phase this predicate cannot answer for, so it
    /// is not asked — see [`read_declarations`], which handles the park as its
    /// own case.
    pub fn opens_the_step(self) -> bool {
        matches!(self, StepPhase::Start | StepPhase::Reopen)
    }
}

/// A stage `arc mark` may declare — the closed vocabulary of [P09].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MarkStage {
    Built,
    Audited,
}

impl MarkStage {
    /// The log marker, which is also the stage's wire spelling.
    pub fn marker(self) -> &'static str {
        match self {
            MarkStage::Built => "built",
            MarkStage::Audited => "audited",
        }
    }
}

/// What an arc's last green verify said about the tree a join would land.
///
/// Both endpoints, because the fit is the arc *replayed onto the live base*:
/// a base that moved after a green verify leaves the recorded head untouched
/// while making the verified tree no longer the tree a join would land.
/// Recording one sha and deriving staleness from it would say `verified` about
/// a tree that no longer exists.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FitFact {
    /// The head the fit was verified at, full sha.
    pub head: String,
    /// The base tip that head was verified onto, full sha.
    pub base: String,
    /// Whether both endpoints still stand: `head` is the arc branch's tip and
    /// `base` is the base branch's tip. Derived at read time from one
    /// `rev-parse` each; nothing about the staleness is stored.
    pub current: bool,
    /// The arc branch's tip is no longer `head`: a round landed, or a replay
    /// rewrote the branch, after the verify. Derived with `current`.
    #[serde(default)]
    pub head_moved: bool,
    /// The base branch's tip is no longer `base`: the base moved after the
    /// verify. Derived with `current`.
    #[serde(default)]
    pub base_moved: bool,
}

/// The head/base pair a `verified` note names, if it names one.
///
/// The note leads with the head and carries the base after `onto`. A note that
/// does not parse into that pair is ignored rather than half-believed — the
/// same reading `read_step_fields` takes of a step note it cannot understand.
pub fn parse_verified_note(note: &str) -> Option<(String, String)> {
    let mut tokens = note.split_whitespace();
    let head = tokens.next()?;
    let base = tokens.skip_while(|t| *t != "onto").nth(1)?;
    if head.is_empty() || base.is_empty() {
        return None;
    }
    Some((head.to_string(), base.to_string()))
}

/// The arc head and base tip an `audited` mark was made against.
///
/// An audit is a verdict about one tree — this head replayed onto this base —
/// so the mark carries both, and readiness is derived from whether they still
/// stand rather than latched from the mark having been made at all.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AuditedPair {
    /// The arc branch's tip when the audit marked, full sha.
    pub head: String,
    /// The base branch's tip when the audit marked, full sha.
    pub base: String,
}

/// The note an `audited` mark writes: the pair first, then whatever the
/// marker said, after a `·`.
pub fn audited_note(pair: &AuditedPair, note: &str) -> String {
    let note = note.trim();
    if note.is_empty() {
        format!("{} onto {}", pair.head, pair.base)
    } else {
        format!("{} onto {} · {note}", pair.head, pair.base)
    }
}

/// The pair an `audited` note leads with, if it leads with one.
///
/// Stricter than [`parse_verified_note`] on purpose: an `audited` note
/// predating the pair is free text ("good shape"), and a sentence that
/// happens to contain the word "onto" must not be read as two shas. So the
/// note must open with `<hex> onto <hex>`, each at least seven characters.
pub fn parse_audited_note(note: &str) -> Option<AuditedPair> {
    let mut tokens = note.split_whitespace();
    let head = tokens.next()?;
    if tokens.next()? != "onto" {
        return None;
    }
    let base = tokens.next()?;
    let is_sha = |s: &str| s.len() >= 7 && s.bytes().all(|b| b.is_ascii_hexdigit());
    (is_sha(head) && is_sha(base)).then(|| AuditedPair {
        head: head.to_string(),
        base: base.to_string(),
    })
}

/// The live tips an arc's readiness is judged against: the arc branch's head
/// and the base branch's tip, each `None` when it cannot be read.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ArcTips {
    pub head: Option<String>,
    pub base: Option<String>,
}

/// What an arc's surviving declarations say about it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ArcDeclarations {
    /// The latest declaration of any kind — the one the stage derives from.
    /// A `step-start` after a `built` correctly demotes the arc back to
    /// implementing, because the last thing declared is the current answer.
    pub latest: Option<ArcDeclaration>,
    /// The latest step declaration's `i`/`N`, which outlives a later `built`
    /// or `audited` so a display can still say how far the run got.
    pub step: Option<(u32, u32)>,
    /// The latest `step-start` note's title — what step `i` *is*, so a display
    /// can say more than a counter. `None` when the note carried no title.
    pub step_title: Option<String>,
    /// The latest `replayed` line's note — where this arc's rounds went when
    /// its base last moved under it. Deliberately not a `latest` declaration: a
    /// replay rewrites history, it does not move the arc's stage.
    pub last_replay: Option<String>,
    /// The latest `verified` line's note — the head the fit was verified at
    /// and the base it was verified onto. Deliberately not a `latest`
    /// declaration, on the same grounds as `last_replay`: verifying reports on
    /// a tree, it does not move the arc's stage.
    pub last_verified: Option<String>,
    /// The pair the latest `audited` line was made against, when its note
    /// carries one. `None` for a generation never audited and for a
    /// pair-less mark written before the pair existed — which
    /// [`audit_current`] reads as stale, since an audit that cannot say what
    /// it was relative to is not one readiness can be derived from.
    pub audited_at: Option<AuditedPair>,
    /// When this generation was first audited: the timestamp of its first
    /// `audited` line. A re-stamp writes later marks and leaves this alone,
    /// so it is when the arc finished, which is what orders a line of arcs
    /// waiting to re-audit against one base when no cycle orders them.
    pub first_audited: Option<String>,
    /// The timestamp of the newest surviving line for this arc's current
    /// generation — when the arc was last touched at all, by any writer. Reset
    /// with everything else at a terminal line, so a reused name reports its own
    /// generation's age. `None` when the generation has logged nothing.
    pub last_activity: Option<String>,
    /// The final step of the run's declared selection — the `--through <m>` the
    /// step verb refuses to start without ([P01]). `None` for a generation that
    /// declared no run, which includes every arc whose log predates the flag.
    pub run_through: Option<u32>,
    /// The first step of the run's declared selection, latched from the first
    /// step declaration to follow the `run-through` line that opened the run.
    ///
    /// Derived rather than written, because the writer records only the run's
    /// *end*. The ordering that makes it correct is the writer's: `step_in`
    /// appends `run-through` before the run's opening `step-start`, and only
    /// when the declared value differs from the generation's current one. So a
    /// `run-through` line means "a new selection begins with the next step
    /// declaration", and everything between two of them belongs to one run.
    ///
    /// `None` for a generation that declared no run, and for the window
    /// between a `run-through` line and the step declaration that follows it.
    pub run_first: Option<u32>,
    /// The latest step declaration is a `step-start`: a step is open and its
    /// work is unfinished.
    pub step_in_flight: bool,
    /// The declared selection finished: the latest step declaration is a
    /// `step-done` whose step number reaches [`Self::run_through`]. `false`
    /// when no run was declared, so a legacy generation never arms on
    /// arithmetic it never recorded.
    pub run_complete: bool,
    /// The open step's waiting hand-off: the latest `yield:` note, until the
    /// step it was written in closes, withdraws or parks. What a resumed
    /// stage reads to know where inside the step it left off ([B05]).
    pub latest_yield: Option<String>,
    /// A `yield:` note is newer than every line that asks a stage for work —
    /// a rotation (`arc-stage`), a compaction (`compact`), a resume or a
    /// continue, and any step declaration. True means the stage ended its
    /// turn on a hand-off nothing has answered yet, which is what the wheel's
    /// step-open compaction keys on ([B06]); the compaction's own line spends
    /// it, so one yield buys one compaction.
    pub yielded_since_ask: bool,
}

/// How a `yield:` hand-off begins ([B05]): the subject of the round commit a
/// stage ends a turn on when it yields mid-step, and the note
/// [`crate::ops::commit_in`] writes beside that round as an `arc-note`.
pub const YIELD_PREFIX: &str = "yield:";

/// Whether an `arc-note` is a stage's mid-step hand-off.
pub fn is_yield_note(note: &str) -> bool {
    note.trim_start().starts_with(YIELD_PREFIX)
}

/// Split an arc-log line into its timestamp, arc, marker, and note fields.
///
/// [`append_arc_log`] joins the four fields with two spaces and trims the
/// note, so the note is whatever follows the third separator — including
/// nothing at all, which is how a teardown line is written.
///
/// Public because the arc-log grammar has exactly one reader: `tugcast`'s
/// draft engine reads the same file for a different purpose and shares this
/// splitter and [`is_terminal`] rather than re-deriving them. Two independent
/// parsers of one grammar is how a compatibility clause comes to hold in one
/// of them and not the other.
pub fn split_log_line(line: &str) -> Option<(&str, &str, &str, &str)> {
    let mut fields = line.trim_end().splitn(4, "  ");
    let timestamp = fields.next()?;
    let arc = fields.next()?;
    let marker = fields.next()?;
    Some((
        timestamp.trim(),
        arc.trim(),
        marker.trim(),
        fields.next().unwrap_or("").trim(),
    ))
}

/// Whether a log line ends an arc generation.
///
/// "Terminal" is spelled several ways because several writers spell it several
/// ways: the join teardown records the squash's sha as the marker and `joined`
/// as the note, and the discard teardown records a bare marker with no note.
///
/// `released` is the discard teardown's *historical* spelling. Arc-logs are
/// append-only and are never rewritten, so every log written before the verb
/// was renamed still carries it. It is read here forever, is never written
/// from here forward, and is not scheduled for removal — dropping it would
/// silently stop ending generations in every log already on disk, and an arc
/// name reused after a discard would be born carrying the previous
/// generation's declarations.
///
/// The join's note is matched by prefix, not equality, for the same reason:
/// it carries the route that landed it (`joined via card`).
pub fn is_terminal(marker: &str, note: &str) -> bool {
    marker == "discarded" || marker == "released" || note == "joined" || note.starts_with("joined ")
}

/// Whether this arc name's newest generation *ended* — a terminal line
/// ([`is_terminal`]) with no `arc-start` after it.
///
/// Neither [`read_declarations`] nor `read_arc` can answer this, and that is
/// deliberate rather than an omission: both apply the generation reset, so a
/// discarded arc reads as no record at all — byte-identical to a name that was
/// briefed and never created. A surface that must tell those two apart is
/// asking a different question, and asks it here, over the same line walk and
/// the same [`is_terminal`] spellings, so there is one answer rather than a
/// per-surface reconstruction of the arc-log grammar.
///
/// `arc-start` is the one line that re-opens a name. It is the first line of
/// every generation, and `arc run <name>` writes it again when it reopens a
/// discarded arc on the documents the discard kept. Nothing else following a
/// terminal line starts a generation — a late `note` or a second teardown
/// belongs to the one that just ended — so only `arc-start` clears the fact.
///
/// A missing log, an empty log, and a name the log never mentions all read
/// `false`: never having started is not having ended.
pub fn arc_has_ended(paths: &Paths, repo_root: &Path, arc: &str) -> bool {
    let path = tugtool_core::paths::arc_log_path_at(paths, repo_root);
    let Ok(text) = fs::read_to_string(&path) else {
        return false;
    };

    let mut ended = false;
    for line in text.lines() {
        let Some((_, name, marker, note)) = split_log_line(line) else {
            continue;
        };
        if name != arc {
            continue;
        }
        if is_terminal(marker, note) {
            ended = true;
        } else if marker == "arc-start" {
            ended = false;
        }
    }
    ended
}

/// When this arc name's newest generation began: the timestamp of its first
/// line.
///
/// The walk is [`arc_has_ended`]'s, with the same [`is_terminal`] spellings. A
/// name's first line opens its first generation whatever its marker (older
/// logs begin with `created` or a round), a terminal line ends it, and only an
/// `arc-start` after a terminal line opens the next. A late note or a second
/// teardown after a terminal line belongs to the generation that ended, so the
/// start stays that generation's.
///
/// Answers for the newest generation whether it is open or ended — an ended
/// one is exactly what the archive keys ([`crate::archive`]). `None` when the
/// log never names `arc`.
pub fn generation_started_at(log_text: &str, arc: &str) -> Option<String> {
    let mut start: Option<&str> = None;
    let mut ended = false;
    for line in log_text.lines() {
        let Some((timestamp, name, marker, note)) = split_log_line(line) else {
            continue;
        };
        if name != arc {
            continue;
        }
        if start.is_none() {
            start = Some(timestamp);
        }
        if is_terminal(marker, note) {
            ended = true;
        } else if marker == "arc-start" && ended {
            start = Some(timestamp);
            ended = false;
        }
    }
    start.map(str::to_owned)
}

/// The sketch id of this arc name's newest generation: the note of that
/// generation's last `arc-sketch` line.
///
/// The walk is [`generation_started_at`]'s. A line after the generation's
/// terminal line still belongs to it, and only an `arc-start` after a terminal
/// line opens the next generation, which starts with no id. Never read this
/// through [`read_declarations`]: that fold resets at every terminal line, so
/// after a discard or an undone join it would hold no id at all.
pub fn generation_sketch_id(log_text: &str, arc: &str) -> Option<String> {
    let mut id: Option<&str> = None;
    let mut ended = false;
    for line in log_text.lines() {
        let Some((_, name, marker, note)) = split_log_line(line) else {
            continue;
        };
        if name != arc {
            continue;
        }
        if is_terminal(marker, note) {
            ended = true;
        } else if marker == "arc-start" && ended {
            id = None;
            ended = false;
        } else if marker == "arc-sketch" && !note.is_empty() {
            id = Some(note);
        }
    }
    id.map(str::to_owned)
}

/// The arc log split by arc name: each name the log mentions, in the order it
/// first appears, with every line naming it, in log order.
///
/// Every per-name walk here ([`arc_generations`], [`generation_sketch_id`],
/// [`generation_started_at`], `cycle::link_status`) reads only the lines that
/// name its arc, so each answers the same over a name's own lines as over the
/// whole log. A reader that asks about every arc walks the log once through
/// this rather than once per name: the log only grows, and a per-name walk
/// over all of it made a search of a long-lived checkout's arcs take seconds.
pub fn arc_logs(log_text: &str) -> Vec<(&str, String)> {
    let mut order: Vec<(&str, String)> = Vec::new();
    let mut index: std::collections::HashMap<&str, usize> = std::collections::HashMap::new();
    for line in log_text.lines() {
        let Some((_, name, _, _)) = split_log_line(line) else {
            continue;
        };
        let slot = *index.entry(name).or_insert_with(|| {
            order.push((name, String::new()));
            order.len() - 1
        });
        let text = &mut order[slot].1;
        text.push_str(line);
        text.push('\n');
    }
    order
}

/// Arc log text a per-name reader walks: text holding at least every line
/// that names `arc`, in log order.
///
/// Every per-name walk ([`generation_started_at`], [`arc_generations`],
/// `cycle::link_status`, `arc::read_arc_in`, …) skips the lines of every
/// other name, so it answers the same over the whole log as over the name's
/// own lines. Plain text answers with itself, which is the whole log; an
/// [`ArcLogIndex`] answers with the name's own lines alone, so a reader that
/// asks about many arcs walks each one's lines rather than the whole log
/// once per question.
pub trait ArcLogLines {
    fn lines_of(&self, arc: &str) -> &str;
}

impl ArcLogLines for str {
    fn lines_of(&self, _arc: &str) -> &str {
        self
    }
}

impl ArcLogLines for String {
    fn lines_of(&self, _arc: &str) -> &str {
        self
    }
}

impl<T: ArcLogLines + ?Sized> ArcLogLines for &T {
    fn lines_of(&self, arc: &str) -> &str {
        (**self).lines_of(arc)
    }
}

/// An arc log split once by arc name: each name's lines, in log order, as
/// [`arc_logs`] splits them. A name the log never mentions has no lines.
///
/// Build one per read of a log and ask it everything: a cycle with a hundred
/// entries asks the log about each entry's arc several times over, and on a
/// long-lived checkout a walk of the whole log per question cost seconds a
/// compose.
#[derive(Debug, Clone, Default)]
pub struct ArcLogIndex {
    by_name: std::collections::HashMap<String, String>,
}

impl ArcLogIndex {
    /// Split `log_text` by arc name.
    pub fn new(log_text: &str) -> Self {
        Self::split(log_text, |_| true)
    }

    /// Split `log_text`, keeping only the names `keep` accepts: the index a
    /// reader builds when it will ask about a few names of a long log.
    pub fn of_names(log_text: &str, keep: impl Fn(&str) -> bool) -> Self {
        Self::split(log_text, keep)
    }

    /// Read this checkout's arc log and split it. A missing or unreadable
    /// log is an empty index, as it is empty text to every reader.
    pub fn read(paths: &Paths, repo_root: &Path) -> Self {
        let path = tugtool_core::paths::arc_log_path_at(paths, repo_root);
        Self::new(&fs::read_to_string(path).unwrap_or_default())
    }

    fn split(log_text: &str, keep: impl Fn(&str) -> bool) -> Self {
        let mut by_name: std::collections::HashMap<String, String> =
            std::collections::HashMap::new();
        for line in log_text.lines() {
            let Some((_, name, _, _)) = split_log_line(line) else {
                continue;
            };
            if !keep(name) {
                continue;
            }
            let text = match by_name.get_mut(name) {
                Some(text) => text,
                None => by_name.entry(name.to_owned()).or_default(),
            };
            text.push_str(line);
            text.push('\n');
        }
        ArcLogIndex { by_name }
    }
}

impl ArcLogLines for ArcLogIndex {
    fn lines_of(&self, arc: &str) -> &str {
        self.by_name.get(arc).map_or("", String::as_str)
    }
}

/// [`generation_started_at`] over this checkout's arc log. A missing or
/// unreadable log is `None`, as a name the log never mentions is.
pub fn generation_start(paths: &Paths, repo_root: &Path, arc: &str) -> Option<String> {
    let path = tugtool_core::paths::arc_log_path_at(paths, repo_root);
    let text = fs::read_to_string(&path).ok()?;
    generation_started_at(&text, arc)
}

/// How one generation of an arc name ended, as the log records it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum GenerationEnd {
    /// No terminal line yet: the generation is still open.
    Open,
    /// It ended in a join; `sha` is the join line's marker.
    Joined { sha: String },
    /// It ended in a discard (or, in the historical spelling, a release).
    Discarded,
}

/// One generation of an arc name: when it started, when and how it ended.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ArcGeneration {
    pub started_at: String,
    /// The terminal line's timestamp; `None` while the generation is open.
    pub ended_at: Option<String>,
    pub end: GenerationEnd,
}

/// Every generation of `arc` the log records, oldest first.
///
/// The walk is [`generation_started_at`]'s: a name's first line opens its
/// first generation, a terminal line ([`is_terminal`]) ends it, a second
/// teardown belongs to the generation that ended, and only an `arc-start`
/// after a terminal line opens the next.
pub fn arc_generations(log_text: &str, arc: &str) -> Vec<ArcGeneration> {
    let mut found: Vec<ArcGeneration> = Vec::new();
    for line in log_text.lines() {
        let Some((timestamp, name, marker, note)) = split_log_line(line) else {
            continue;
        };
        if name != arc {
            continue;
        }
        let ended = found.last().is_some_and(|g| g.end != GenerationEnd::Open);
        if found.is_empty() || (ended && marker == "arc-start") {
            found.push(ArcGeneration {
                started_at: timestamp.to_owned(),
                ended_at: None,
                end: GenerationEnd::Open,
            });
            if !is_terminal(marker, note) {
                continue;
            }
        }
        let current = found.last_mut().expect("a generation was opened above");
        if current.end == GenerationEnd::Open && is_terminal(marker, note) {
            current.ended_at = Some(timestamp.to_owned());
            current.end = if marker == "discarded" || marker == "released" {
                GenerationEnd::Discarded
            } else {
                GenerationEnd::Joined {
                    sha: marker.to_owned(),
                }
            };
        }
    }
    found
}

/// What became of an arc name's newest generation, as the log records it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ArcFate {
    /// The generation has no terminal line after it: the arc is still open.
    Live,
    /// The generation ended in a join; `sha` is the join line's marker, the
    /// squash commit the arc's work landed as.
    Joined { sha: String },
}

/// Every arc name the log knows, with its newest generation's fate.
///
/// This is the walk [`arc_has_ended`] makes, over every name at once and with
/// the same [`is_terminal`] spellings, so the two cannot disagree about where
/// a generation ends. A name whose newest generation was discarded (or, in the
/// historical spelling, released) is **absent** from the map: nothing of it is
/// left to open, so a reader asking after it is told it is missing rather than
/// handed a fate with no act behind it.
///
/// A name's first line opens its first generation whatever its marker. Most
/// generations begin with `arc-start`, but older logs hold names whose first
/// line is a `created` or a round, and those arcs were real — some of them
/// joined. After a terminal line only `arc-start` opens a new generation; a
/// late `note` or a second teardown belongs to the generation that just
/// ended, which is the rule [`arc_has_ended`] keeps.
pub fn arc_fates(text: &str) -> BTreeMap<String, ArcFate> {
    // Per name: `Some(fate)` while the newest generation is open or joined,
    // `None` once it was discarded. The `bool` is whether the generation has
    // ended, so a line after a terminal one can be told apart.
    let mut walk: BTreeMap<&str, (Option<ArcFate>, bool)> = BTreeMap::new();
    for line in text.lines() {
        let Some((_, name, marker, note)) = split_log_line(line) else {
            continue;
        };
        if name.is_empty() {
            continue;
        }
        let entry = walk.entry(name).or_insert((Some(ArcFate::Live), false));
        if is_terminal(marker, note) {
            if entry.1 {
                // A second teardown belongs to the generation that ended.
                continue;
            }
            entry.1 = true;
            entry.0 = if marker == "discarded" || marker == "released" {
                None
            } else {
                Some(ArcFate::Joined {
                    sha: marker.to_owned(),
                })
            };
        } else if marker == "arc-start" && entry.1 {
            *entry = (Some(ArcFate::Live), false);
        }
    }
    walk.into_iter()
        .filter_map(|(name, (fate, _))| fate.map(|f| (name.to_owned(), f)))
        .collect()
}

/// Read the `i`/`N` a step declaration's note leads with. An unparseable note
/// is skipped rather than guessed at.
///
/// Public on the same grounds as [`split_log_line`]: the arc-log grammar has
/// one set of readers, all in `tugcast`, and a second parser of it is how a
/// clause comes to hold in one reader and not the other. The quiet-line
/// observer (`feeds/arc_notes.rs`) reads the same notes this does.
pub fn read_step_fields(note: &str) -> Option<(u32, u32)> {
    let token = note.split_whitespace().next()?;
    let (current, total) = token.split_once('/')?;
    Some((current.parse().ok()?, total.parse().ok()?))
}

/// The title a `step-start` note carries after its `i/N` token. The tail is
/// written as `Step {i}: {title}`, so that spelled-out prefix is stripped back
/// off; any other tail is kept verbatim. Empty reads as no title.
///
/// Public for the same reason [`read_step_fields`] is. On a `step-done` the
/// tail is the round's sha rather than a title, and this reads it unchanged —
/// which is what the quiet line wants there too.
pub fn read_step_title(note: &str, current: u32) -> Option<String> {
    let (_, tail) = note.split_once(char::is_whitespace)?;
    let tail = tail.trim();
    let title = tail
        .strip_prefix(&format!("Step {current}:"))
        .map(str::trim)
        .unwrap_or(tail);
    (!title.is_empty()).then(|| title.to_owned())
}

/// The declarations an arc's *current generation* has made ([P02]).
///
/// Lines are filtered to the arc by name, then everything at or before its
/// last terminal line is discarded: the log is append-only across generations,
/// so without that reset a name reused after a join would be born `audited`.
/// A missing log, an empty log, and a log with nothing after the terminal line
/// all read as no declarations.
///
/// **Reading a log written by a newer build.** Every marker this match does
/// not know falls through the `_` arm having still dated the arc, so a reader
/// that predates `step-reset` and `step-reopen` degrades rather than refuses:
/// it keeps answering from the markers it does know. The degradation has a
/// direction worth naming — an old reader sees a reopened step's earlier
/// `step-done` as the last word and so still arms the join, which is exactly
/// the behaviour it had before the markers existed. That is the skew rule
/// W1 settled: a new fact an old reader cannot see leaves it where it was.
pub fn read_declarations(paths: &Paths, repo_root: &Path, arc: &str) -> ArcDeclarations {
    let path = tugtool_core::paths::arc_log_path_at(paths, repo_root);
    let Ok(text) = fs::read_to_string(&path) else {
        return ArcDeclarations::default();
    };

    let mut found = ArcDeclarations::default();
    // The run's **frontier** — the highest step number a close has reached —
    // and the steps still open or parked. Two facts rather than one, because
    // "the run got this far" and "the last step line was about step n" stop
    // being the same sentence the moment a *finished* step is reopened: a
    // completed five-step run whose step 2 is reopened and re-closed ends on
    // `step-done 2`, and a fold that read only the last line would take the
    // run back to step 2 and never arm the join again.
    //
    // Both are kept beside `found` rather than on it because the completion
    // arithmetic is answered once, after the fold.
    //
    // Skew: no new marker — this is arithmetic over lines that already exist,
    // so a reader older than it degrades to the single-number fold. That fold
    // agrees everywhere except a middle step's reopen, where it leaves the
    // join un-armed rather than arming one it should not. The safe direction.
    let mut frontier: Option<u32> = None;
    let mut outstanding: BTreeSet<u32> = BTreeSet::new();
    for line in text.lines() {
        let Some((timestamp, name, marker, note)) = split_log_line(line) else {
            continue;
        };
        if name != arc {
            continue;
        }
        if is_terminal(marker, note) {
            found = ArcDeclarations::default();
            frontier = None;
            outstanding.clear();
            continue;
        }
        // Every surviving line dates the arc, whatever it declares — including
        // markers this match ignores, which is what lets a `created` line give an
        // arc an age without giving it a stage.
        found.last_activity = Some(timestamp.to_owned());
        match marker {
            "step-start" | "step-done" | "step-withdrawn" | "step-reset" | "step-reopen" => {
                if let Some((current, total)) = read_step_fields(note) {
                    found.latest = Some(ArcDeclaration::Step { current, total });
                    found.step = Some((current, total));
                    // The run's opening step, latched once per selection: the
                    // `run-through` line that began this run cleared it, so
                    // the first declaration after that line is where the run
                    // starts and every later one leaves it alone. Only under a
                    // declared run — a generation that never declared one has
                    // no selection for a first step to be the first *of*.
                    if found.run_through.is_some() {
                        found.run_first.get_or_insert(current);
                    }
                    // Any step declaration answers a hand-off: the stage
                    // moved the ledger after it, so it is working again.
                    found.yielded_since_ask = false;
                    match marker {
                        // The two markers that leave a step *open*. Both carry
                        // a title in the note's tail, and both put the step
                        // back among the outstanding, which is what un-arms
                        // the join: a reopened step means the run is no longer
                        // finished, and nothing but this line says so. The
                        // frontier is left alone — how far the run once got is
                        // not unlearned by reopening something behind it.
                        "step-start" | "step-reopen" => {
                            found.step_title = read_step_title(note, current);
                            found.step_in_flight = true;
                            outstanding.insert(current);
                        }
                        // A park neither opens nor closes. The step is not in
                        // flight and the run has not advanced past it, so the
                        // step stays outstanding exactly as a reopen leaves it
                        // — a selection with a parked step in it is not
                        // finished, whichever step it is.
                        "step-reset" => {
                            found.step_title = read_step_title(note, current);
                            found.step_in_flight = false;
                            found.latest_yield = None;
                            outstanding.insert(current);
                        }
                        // The closes. A done note's tail is the round's sha,
                        // not a title — the start's title stays current until
                        // the next one. A withdrawal ends a step and advances
                        // the run exactly as a completion does, which is what
                        // keeps an arc whose final selected step was withdrawn
                        // joinable rather than wedged. The frontier only ever
                        // rises, so re-closing a reopened middle step settles
                        // its debt without dragging the run back to it.
                        _ => {
                            found.step_in_flight = false;
                            found.latest_yield = None;
                            outstanding.remove(&current);
                            frontier = Some(frontier.map_or(current, |far| far.max(current)));
                        }
                    }
                }
            }
            "built" => found.latest = Some(ArcDeclaration::Built),
            "audited" => {
                found.latest = Some(ArcDeclaration::Audited);
                found.audited_at = parse_audited_note(note);
                if found.first_audited.is_none() {
                    found.first_audited = Some(timestamp.to_owned());
                }
            }
            "replayed" => found.last_replay = Some(note.to_owned()),
            "verified" => found.last_verified = Some(note.to_owned()),
            "arc-note" if is_yield_note(note) => {
                found.latest_yield = Some(note.trim().to_owned());
                found.yielded_since_ask = true;
            }
            // The lines the wheel writes when it asks a stage for work. A
            // rotation seats a session that has read no hand-off yet, which
            // is why it spends the yield without clearing it: the fresh
            // stage still resumes from it.
            "compact" | "arc-stage" | "arc-resume" | "arc-continue" => {
                found.yielded_since_ask = false;
            }
            "run-through" => {
                found.run_through = note.trim().parse().ok();
                // A new selection is being declared: whatever step opened the
                // *previous* run is no longer this run's first.
                found.run_first = None;
            }
            _ => {}
        }
    }
    found.run_complete = match (frontier, found.run_through) {
        // Both halves are load-bearing: the run reached the end of its
        // selection, *and* nothing it passed on the way is open again.
        (Some(reached), Some(through)) => reached >= through && outstanding.is_empty(),
        _ => false,
    };
    found
}

/// Whether an arc has finished the work somebody asked it for, and so may be
/// offered for joining (Spec S02).
///
/// The whole point is that no chore stands between finishing and being offered:
/// the inputs are facts the arc already recorded, so a run that narrates
/// nothing still arms the arc.
///
/// **Under a live wheel there is no way to be armed.** Every arc — plain and
/// planned alike — ends in an audit, and the audit is by design a stage that
/// commits fixup rounds. So an offer made before it is an offer to land work
/// a stage is still changing, and the Changes shade read **Ready to join**
/// through the whole of one on 2026-09-02. Nor does the audit's own mark arm
/// a live wheel: the mark is written mid-turn, and the wheel stays live until
/// `arc-done` follows it. A join pressed in that window landed the work, and
/// the wheel, still reading the arc as its own, re-seated an audit over an
/// empty copy of the arc it recreated. The arc is ready when it is done.
/// `run_complete` and `built` are not retired, only deferred: a run whose
/// last step closed still records `run_complete`, it simply is not *offered*
/// yet.
///
/// `wheel` is the caller's reading of the arc record ([`WheelReading`]).
/// [`WheelReading::Live`] is a record that exists, is not `done`, and carries
/// no stop. [`WheelReading::Stopped`] is a standing `arc-stop` on a record
/// that is not `done`, whichever stage the stop names: a stop in any stage of
/// a wheel-driven arc is the same fact — the audit has not marked — whoever
/// stopped it and for whatever reason, so the offer waits for the audit's
/// mark exactly as it does under a live wheel. The escape from a broken wheel
/// is the unaudited join: `arc join` lands an unaudited branch and its receipt
/// says so, but that is the user's act and is never called ready.
/// `arc-resume` clears the stop and the wheel is live again.
/// [`WheelReading::Off`] is what remains: no record is every hand-driven arc,
/// untouched, and `arc-done` is an arc that reached its terminal line.
///
/// With the wheel off, the three original ways to be armed are restored
/// verbatim, one for each way work is asked for:
///
/// 1. the declared selection finished — `done(m)` against the run's
///    `--through <m>` ([P01]);
/// 2. `built` was declared — the hand-driven "I say it's done", and the
///    unblock for any generation whose log predates the declaration ([P03]);
/// 3. the generation declared no steps at all — a plan-less arc, where every
///    committed round is itself the completed unit of asked work ([P02]).
///
/// An arc mid-step satisfies neither 1 nor 3, so an open step is never ready.
///
/// **An `audited` mark answers for itself once no wheel is live.** Under a
/// stopped wheel or none, it is ready exactly while the arc head and base tip
/// it was made against are the live `tips` ([`audit_current`]); either moving
/// makes it audit-stale, and the other arms do not rescue it.
///
/// Dirt is measured over *tracked* paths only: the join's preamble commits
/// tracked changes, so an untracked scratch file must not hold the arc hostage
/// — the same distinction the join blockers draw. The arc's own plan is
/// excluded from that count by the callers ([`unfinished_tracked_dirt`]): the
/// step verb rewrites the ledger row *after* the round commits, so a finished
/// run always ends with its plan dirty, and counting that would leave every
/// completed selection permanently unready.
/// Tracked dirt that represents *unfinished work*, which is now all of it.
///
/// This once excluded the plan the arc was driving, because the ledger row a
/// step verb writes lands after the round it describes has already been
/// committed and a finished run would otherwise end with its plan dirty. The
/// plan is no longer in the worktree — it lives at
/// `<repo>/.tug/arcs/<name>/plan.md`, outside every tree git watches — so a
/// tracked edit in the worktree is work in flight and nothing else.
pub fn unfinished_tracked_dirt(dirt: &[String]) -> bool {
    !dirt.is_empty()
}

/// What the arc record says about the wheel, as [`join_ready`] reads it.
///
/// Derived in one place from the record both callers already hold, so the
/// feed and `arc status` cannot disagree about one arc.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WheelReading {
    /// A record exists, is not `done`, and carries no stop: a stage is seated
    /// or about to be, and the audit's own declaration is the only arming.
    Live,
    /// A standing stop on a record that is not `done`, in any stage. The
    /// audit did not mark, and the stop is not a substitute for its mark.
    Stopped,
    /// No record, or a `done` record: no wheel stands over the arc, and the
    /// three pre-wheel arms answer.
    Off,
}

impl WheelReading {
    pub fn of(record: Option<&crate::arc::ArcRecord>) -> Self {
        match record {
            Some(record) if record.done => Self::Off,
            Some(record) => match &record.stopped {
                None => Self::Live,
                Some(_) => Self::Stopped,
            },
            None => Self::Off,
        }
    }
}

pub fn join_ready(
    rounds: u32,
    worktree_dirty_tracked: bool,
    joining: bool,
    decls: &ArcDeclarations,
    has_plan: bool,
    wheel: WheelReading,
    tips: &ArcTips,
) -> bool {
    if joining || rounds < 1 || worktree_dirty_tracked {
        return false;
    }
    // A standing audit vouched for one head on one base, and is current only
    // while both still stand. It is the answer for a stopped wheel and for no
    // wheel at all — an arc whose run finished reads `Off` the moment its
    // record goes `done`, exactly when the base is most likely to move under
    // it, and the pre-wheel arms below would otherwise call it ready over a
    // tree nobody audited. It is not the answer under a live wheel: the mark
    // says the audit signed off on a tree, and only `arc-done` says the stage
    // that could still change that tree has ended. A join pressed between the
    // two lands the work and leaves the still-running wheel to re-seat itself
    // over an arc that no longer exists.
    if matches!(decls.latest, Some(ArcDeclaration::Audited)) {
        return wheel != WheelReading::Live && audit_current(decls, tips);
    }
    match wheel {
        // Nothing arms a live wheel, and only the audit's declaration a
        // stopped one — both answered above.
        // Not `run_complete`, not `built`: the implement stage declares
        // `built` itself, and the stage that may still change the code runs
        // after it. A stop in any stage is the same reading: the audit did not
        // mark, and the stop does not make it have.
        WheelReading::Live | WheelReading::Stopped => {
            return false;
        }
        WheelReading::Off => {}
    }
    decls.run_complete
        || matches!(decls.latest, Some(ArcDeclaration::Built))
        // A plan-less arc arms on every round. An arc that adopted a plan
        // and has not yet declared a step is a run that has not started —
        // its one round is the adoption itself — and is not joinable.
        || (!has_plan && decls.step.is_none())
}

/// Whether the standing `audited` mark still describes the tree a join would
/// land: the arc head and base tip it was made against are both the live
/// tips. A base that moved means the audit never saw the base the arc would
/// land on; a head that moved means a round landed after it — and a round is
/// a head move, so no new round needs a case of its own.
///
/// A pair-less mark is never current: it cannot say what it was relative to.
/// Nor is a tip that cannot be read, which is an arc whose fit nothing can
/// vouch for.
pub fn audit_current(decls: &ArcDeclarations, tips: &ArcTips) -> bool {
    let Some(pair) = decls.audited_at.as_ref() else {
        return false;
    };
    tips.head.as_deref() == Some(pair.head.as_str())
        && tips.base.as_deref() == Some(pair.base.as_str())
}

/// Whether the arc stands audited by a mark that no longer describes it — the
/// **audit-stale** reading: the latest declaration is `audited` and
/// [`audit_current`] says it has gone stale.
pub fn audit_stale(decls: &ArcDeclarations, tips: &ArcTips) -> bool {
    matches!(decls.latest, Some(ArcDeclaration::Audited)) && !audit_current(decls, tips)
}

/// Whether a stale audit went stale **only on the base side**: the arc head
/// the mark was made against is still the live head, so no round landed after
/// it and the arc's own bytes are the ones the audit read. That is the one
/// staleness the machine may answer by itself — replay, verify, re-stamp —
/// because nothing in it needs a reading of new work. A pair-less mark, or a
/// head that cannot be read, is never base-only.
pub fn audit_stale_on_base_only(decls: &ArcDeclarations, tips: &ArcTips) -> bool {
    let Some(pair) = decls.audited_at.as_ref() else {
        return false;
    };
    audit_stale(decls, tips) && tips.head.as_deref() == Some(pair.head.as_str())
}

/// Which of the audited pair's two endpoints no longer stands.
///
/// Serialized as its [`AuditStaleness::as_str`] word, so the status a re-audit
/// reads and the wire the deck reads spell it the same way.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AuditStaleness {
    /// A round landed after the audit: the arc head moved, the base did not.
    Head,
    /// The base moved under the audit, and no round landed after it.
    Base,
    /// Both moved — or the mark names no pair, or a tip cannot be read, so
    /// nothing can say which one did.
    Both,
}

impl AuditStaleness {
    /// The word the wire and the logs spell it with.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Head => "head",
            Self::Base => "base",
            Self::Both => "both",
        }
    }
}

/// Why a standing audit no longer describes the arc, or `None` when it is
/// current or there is no audit to be stale. The same reading as
/// [`audit_stale`], split by endpoint.
pub fn audit_staleness(decls: &ArcDeclarations, tips: &ArcTips) -> Option<AuditStaleness> {
    if !audit_stale(decls, tips) {
        return None;
    }
    let Some(pair) = decls.audited_at.as_ref() else {
        return Some(AuditStaleness::Both);
    };
    let head_moved = tips.head.as_deref() != Some(pair.head.as_str());
    let base_moved = tips.base.as_deref() != Some(pair.base.as_str());
    Some(match (head_moved, base_moved) {
        (true, false) => AuditStaleness::Head,
        (false, true) => AuditStaleness::Base,
        _ => AuditStaleness::Both,
    })
}

/// How far through the *declared run* a stepped arc has got: `(position,
/// length)`, both 1-based, position within the selection rather than within
/// the plan.
///
/// This is the number every glanceable counter shows. A run of steps 5–7 with
/// step 6 open answers `(2, 3)` — the unit the user asked for — while the
/// plan-absolute `6/10` stays available in [`ArcDeclarations::step`] for the
/// ring, which draws the whole plan and lights this span across it.
///
/// `None` whenever the arithmetic cannot be trusted, and a display then falls
/// back to the plan's own counters: no declared run (every generation whose
/// log predates `--through`), no step declared yet, or a log whose shape
/// defeats the span — a `through` before the run's first step, which a
/// hand-edited log can produce and which must degrade rather than panic.
///
/// A finished selection pins position to length: the run's last `step-done`
/// leaves `step_current` at `through` already, so the clamp is belt rather
/// than braces, but it means a completed run reads `3/3` under every log shape
/// instead of drifting on an odd one.
pub fn run_fraction(decls: &ArcDeclarations) -> Option<(u32, u32)> {
    let through = decls.run_through?;
    let first = decls.run_first?;
    let (current, _) = decls.step?;
    if through < first {
        return None;
    }
    let length = through - first + 1;
    let position = if decls.run_complete {
        length
    } else {
        current
            .saturating_sub(first)
            .saturating_add(1)
            .clamp(1, length)
    };
    Some((position, length))
}

/// Append the run's declared selection — the `--through <m>` of [P01], Spec S01.
///
/// Written by `step start` before the step's own declaration, and only when the
/// value differs from what the generation already declared, so re-entering an
/// interrupted step writes no duplicate.
pub fn append_run_through(
    paths: &Paths,
    repo_root: &Path,
    arc: &str,
    through: u32,
) -> Result<(), TugError> {
    append_arc_log(paths, repo_root, arc, "run-through", &through.to_string())
}

/// Append a step declaration (Spec S01). `tail` is the step's title on a start
/// and the round's short sha on a done; the `i/N` prefix is written here so no
/// call site has to spell the note's grammar.
pub fn append_step_declaration(
    paths: &Paths,
    repo_root: &Path,
    arc: &str,
    phase: StepPhase,
    current: u32,
    total: u32,
    tail: &str,
) -> Result<(), TugError> {
    append_arc_log(
        paths,
        repo_root,
        arc,
        phase.marker(),
        step_declaration_note(current, total, tail).trim(),
    )
}

/// The note a step declaration carries: the `i/N` token [`read_step_fields`]
/// reads, then whatever tail the phase wrote.
///
/// One function because there are now two writers — [`append_step_declaration`]
/// and `ops::write_step_pair`, which holds its log handle open across the
/// table's rename — and two spellings of one grammar is how a reader comes to
/// understand one of them and not the other.
pub fn step_declaration_note(current: u32, total: u32, tail: &str) -> String {
    format!("{current}/{total} {}", tail.trim())
}

/// Append a `built` or `audited` declaration (Spec S01, [P09]).
pub fn append_mark_declaration(
    paths: &Paths,
    repo_root: &Path,
    arc: &str,
    stage: MarkStage,
    note: &str,
) -> Result<(), TugError> {
    append_arc_log(paths, repo_root, arc, stage.marker(), note)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn arc_fates_reads_each_names_newest_generation() {
        let log = "\
2026-11-01T00:00:00Z  live-one  arc-start  arc/live-one-brief.md
2026-11-01T00:01:00Z  live-one  abc1234  Step 1: something
2026-11-02T00:00:00Z  joined-one  arc-start  arc/joined-one-brief.md
2026-11-02T00:05:00Z  joined-one  302d43b5d1  joined
2026-11-02T00:06:00Z  joined-one  note  a late word after the join
2026-11-03T00:00:00Z  via-card  arc-start  arc/via-card-brief.md
2026-11-03T00:05:00Z  via-card  9ac1e0f2aa  joined via card
2026-11-04T00:00:00Z  gone  arc-start  arc/gone-brief.md
2026-11-04T00:05:00Z  gone  discarded
2026-11-05T00:00:00Z  old-gone  arc-start  arc/old-gone-brief.md
2026-11-05T00:05:00Z  old-gone  released
2026-11-06T00:00:00Z  reborn  arc-start  arc/reborn-brief.md
2026-11-06T00:05:00Z  reborn  discarded
2026-11-06T00:06:00Z  reborn  arc-start  arc/reborn-brief.md
2026-11-07T00:00:00Z  no-start  created  worktree made
2026-11-07T00:05:00Z  no-start  77aa88bb  joined
2026-11-08T00:00:00Z  twice  arc-start  arc/twice-brief.md
2026-11-08T00:05:00Z  twice  11112222  joined
2026-11-08T00:06:00Z  twice  discarded
";
        let fates = arc_fates(log);
        assert_eq!(fates.get("live-one"), Some(&ArcFate::Live));
        assert_eq!(
            fates.get("joined-one"),
            Some(&ArcFate::Joined {
                sha: "302d43b5d1".into()
            }),
            "a note after the join belongs to the generation that ended"
        );
        assert_eq!(
            fates.get("via-card"),
            Some(&ArcFate::Joined {
                sha: "9ac1e0f2aa".into()
            })
        );
        assert_eq!(fates.get("gone"), None, "a discarded arc is absent");
        assert_eq!(fates.get("old-gone"), None, "the historical spelling too");
        assert_eq!(
            fates.get("reborn"),
            Some(&ArcFate::Live),
            "arc-start after a discard opens a new generation"
        );
        assert_eq!(
            fates.get("no-start"),
            Some(&ArcFate::Joined {
                sha: "77aa88bb".into()
            }),
            "a first line other than arc-start still opens a generation"
        );
        assert_eq!(
            fates.get("twice"),
            Some(&ArcFate::Joined {
                sha: "11112222".into()
            }),
            "a second teardown belongs to the generation that ended"
        );
        assert_eq!(fates.len(), 6);
    }

    #[test]
    fn generation_started_at_answers_for_the_newest_generation() {
        let log = "\
2026-11-01T00:00:00Z  open  arc-start  arc/open-brief.md
2026-11-01T00:01:00Z  open  abc1234  Step 1: something
2026-11-01T00:02:00Z  open  arc-start  a resume re-start, not a new generation
2026-11-02T00:00:00Z  reused  arc-start  arc/reused-brief.md
2026-11-02T00:05:00Z  reused  302d43b5d1  joined
2026-11-03T00:00:00Z  reused  arc-start  arc/reused-brief.md
2026-11-04T00:00:00Z  legacy  created  worktree made
2026-11-04T00:05:00Z  legacy  77aa88bb  joined
2026-11-05T00:00:00Z  late  arc-start  arc/late-brief.md
2026-11-05T00:05:00Z  late  discarded
2026-11-05T00:06:00Z  late  arc-note  a late word after the discard
";
        assert_eq!(
            generation_started_at(log, "open").as_deref(),
            Some("2026-11-01T00:00:00Z"),
            "an arc-start inside an open generation does not restart it"
        );
        assert_eq!(
            generation_started_at(log, "reused").as_deref(),
            Some("2026-11-03T00:00:00Z"),
            "an arc-start after a join opens the newest generation"
        );
        assert_eq!(
            generation_started_at(log, "legacy").as_deref(),
            Some("2026-11-04T00:00:00Z"),
            "a first line other than arc-start still opens a generation"
        );
        assert_eq!(
            generation_started_at(log, "late").as_deref(),
            Some("2026-11-05T00:00:00Z"),
            "a late note belongs to the generation that ended"
        );
        assert_eq!(generation_started_at(log, "absent"), None);
        assert_eq!(generation_started_at("", "open"), None);
    }

    #[test]
    fn generation_sketch_id_keeps_the_id_past_a_terminal_line_and_drops_it_at_a_new_start() {
        let log = "\
2026-11-02T00:00:00Z  s  arc-start  brief.md
2026-11-02T00:01:00Z  s  arc-sketch  3f9a1c2e
2026-11-02T00:05:00Z  s  discarded
2026-11-02T00:06:00Z  s  arc-note  a late word
";
        assert_eq!(generation_sketch_id(log, "s").as_deref(), Some("3f9a1c2e"));
        let reused = format!("{log}2026-11-03T00:00:00Z  s  arc-start  brief.md\n");
        assert_eq!(generation_sketch_id(&reused, "s"), None);
        assert_eq!(generation_sketch_id(log, "other"), None);
    }

    #[test]
    fn arc_generations_records_each_start_end_and_fate() {
        let log = "\
2026-11-02T00:00:00Z  reused  arc-start  arc/reused-brief.md
2026-11-02T00:05:00Z  reused  302d43b5d1  joined
2026-11-02T00:06:00Z  reused  302d43b5d1  joined via card
2026-11-03T00:00:00Z  reused  arc-start  arc/reused-brief.md
2026-11-03T00:05:00Z  reused  discarded
2026-11-04T00:00:00Z  reused  arc-start  arc/reused-brief.md
2026-11-04T00:01:00Z  reused  arc-note  still going
";
        let gens = arc_generations(log, "reused");
        assert_eq!(
            gens,
            vec![
                ArcGeneration {
                    started_at: "2026-11-02T00:00:00Z".into(),
                    ended_at: Some("2026-11-02T00:05:00Z".into()),
                    end: GenerationEnd::Joined {
                        sha: "302d43b5d1".into()
                    },
                },
                ArcGeneration {
                    started_at: "2026-11-03T00:00:00Z".into(),
                    ended_at: Some("2026-11-03T00:05:00Z".into()),
                    end: GenerationEnd::Discarded,
                },
                ArcGeneration {
                    started_at: "2026-11-04T00:00:00Z".into(),
                    ended_at: None,
                    end: GenerationEnd::Open,
                },
            ]
        );
        assert!(arc_generations(log, "absent").is_empty());
    }

    #[test]
    fn arc_logs_splits_by_name_and_each_walk_answers_the_same_over_its_own_lines() {
        let log = "\
2026-11-02T00:00:00Z  a  arc-start  a.md
2026-11-02T00:00:30Z  b  arc-start  b.md
2026-11-02T00:01:00Z  a  arc-sketch  3f9a1c2e
2026-11-02T00:02:00Z  b  302d43b5d1  joined
2026-11-02T00:05:00Z  a  discarded
2026-11-02T00:06:00Z  b  302d43b5d1  joined via card
2026-11-03T00:00:00Z  a  arc-start  a.md
2026-11-03T00:01:00Z  a  arc-sketch  00ff00ff
";
        let split = arc_logs(log);
        let names: Vec<&str> = split.iter().map(|(n, _)| *n).collect();
        assert_eq!(names, vec!["a", "b"], "names in first-appearance order");
        for (name, own) in &split {
            assert!(
                own.lines()
                    .all(|l| split_log_line(l).is_some_and(|(_, n, _, _)| n == *name))
            );
            assert_eq!(arc_generations(own, name), arc_generations(log, name));
            assert_eq!(
                generation_sketch_id(own, name),
                generation_sketch_id(log, name)
            );
            assert_eq!(
                generation_started_at(own, name),
                generation_started_at(log, name)
            );
        }
        assert!(arc_logs("").is_empty());
    }

    #[test]
    fn arc_fates_of_an_empty_log_is_empty() {
        assert!(arc_fates("").is_empty());
    }

    /// A scratch data dir plus the repo root whose arc log it holds. Both
    /// live as long as the fixture; `paths` roots the engine at the data dir.
    struct LogFixture {
        _home: tempfile::TempDir,
        repo: tempfile::TempDir,
        paths: Paths,
    }

    impl LogFixture {
        fn root(&self) -> &Path {
            self.repo.path()
        }
    }

    /// Redirect the data dir and hand back a repo root whose project state dir
    /// holds `lines` as its arc log. An empty `lines` writes no log at all.
    fn log_repo(lines: &str) -> LogFixture {
        let home = tempfile::tempdir().expect("tempdir");
        let paths = Paths::under(home.path());
        let repo = tempfile::tempdir().expect("tempdir");
        if !lines.is_empty() {
            let state = project_state_dir_at(&paths, repo.path());
            fs::create_dir_all(&state).expect("state dir");
            fs::write(state.join(tugtool_core::paths::ARC_LOG), lines).expect("write log");
        }
        LogFixture {
            _home: home,
            repo,
            paths,
        }
    }

    /// One log line in the shape [`append_arc_log`] writes.
    fn log_line(arc: &str, marker: &str, note: &str) -> String {
        log_line_at("2026-08-14T12:00:00Z", arc, marker, note)
    }

    /// The same, with the timestamp field spelled out — for the reads that are
    /// *about* the timestamp and need the lines to differ.
    fn log_line_at(at: &str, arc: &str, marker: &str, note: &str) -> String {
        format!("{at}  {arc}  {marker}  {note}\n")
    }

    #[test]
    fn a_tempdir_repo_without_a_redirect_is_refused() {
        let repo = tempfile::tempdir().expect("tempdir");
        assert!(temp_repo_without_redirect(repo.path(), true));
    }

    #[test]
    fn a_redirected_tempdir_repo_is_allowed() {
        let repo = tempfile::tempdir().expect("tempdir");
        assert!(!temp_repo_without_redirect(repo.path(), false));
    }

    #[test]
    fn a_repo_outside_the_temp_directory_is_allowed() {
        // The checkout this test is compiled from — a real project root.
        let repo = Path::new(env!("CARGO_MANIFEST_DIR"));
        assert!(!temp_repo_without_redirect(repo, true));
    }

    #[test]
    fn declarations_are_empty_without_a_log() {
        let fixture = log_repo("");
        assert_eq!(
            read_declarations(&fixture.paths, fixture.root(), "some-arc"),
            ArcDeclarations::default()
        );
    }

    #[test]
    fn a_yield_waits_until_an_ask_spends_it_and_a_close_retires_it() {
        let yield_note = "yield: wired the facts; files: arc.rs; next: tests";
        let read = |lines: &[String]| {
            let fixture = log_repo(&lines.concat());
            read_declarations(&fixture.paths, fixture.root(), "d")
        };
        let mut lines = vec![
            log_line("d", "run-through", "3"),
            log_line("d", "step-start", "2/3 Facts"),
            log_line("d", "abc1234", "Step 2: Facts"),
            log_line("d", "arc-note", yield_note),
        ];
        let waiting = read(&lines);
        assert!(waiting.yielded_since_ask, "nothing has answered the yield");
        assert_eq!(waiting.latest_yield.as_deref(), Some(yield_note));

        // The wheel's compaction spends the yield; the hand-off still waits
        // for the stage that resumes from it.
        lines.push(log_line("d", "compact", "at 0.62 >= 0.60"));
        let compacted = read(&lines);
        assert!(!compacted.yielded_since_ask);
        assert_eq!(compacted.latest_yield.as_deref(), Some(yield_note));

        // A note that is not a hand-off is not one.
        lines.push(log_line("d", "arc-note", "second review skipped"));
        assert!(!read(&lines).yielded_since_ask);

        // Closing the step retires the hand-off.
        lines.push(log_line("d", "step-done", "2/3 def5678"));
        let closed = read(&lines);
        assert!(!closed.yielded_since_ask);
        assert_eq!(closed.latest_yield, None);
    }

    #[test]
    fn a_rotation_and_a_resume_each_spend_a_yield() {
        for asker in ["arc-stage", "arc-resume", "arc-continue"] {
            let fixture = log_repo(&format!(
                "{}{}{}",
                log_line("d", "step-start", "1/2 One"),
                log_line("d", "arc-note", "yield: half; next: rest"),
                log_line("d", asker, "implement"),
            ));
            let found = read_declarations(&fixture.paths, fixture.root(), "d");
            assert!(!found.yielded_since_ask, "{asker} asks the stage again");
            assert!(found.latest_yield.is_some(), "{asker} keeps the hand-off");
        }
    }

    #[test]
    fn a_discarded_arc_reads_as_ended() {
        let fixture = log_repo(&format!(
            "{}{}",
            log_line("d", "arc-start", "arc/idea.md"),
            log_line("d", "discarded", ""),
        ));
        assert!(arc_has_ended(&fixture.paths, fixture.root(), "d"));
    }

    #[test]
    fn the_historical_released_spelling_still_ends_an_arc() {
        let fixture = log_repo(&format!(
            "{}{}",
            log_line("d", "arc-start", "arc/idea.md"),
            log_line("d", "released", ""),
        ));
        assert!(
            arc_has_ended(&fixture.paths, fixture.root(), "d"),
            "a log written before the verb was renamed still ends its arc"
        );
    }

    #[test]
    fn both_join_spellings_end_an_arc() {
        let bare = log_repo(&format!(
            "{}{}",
            log_line("d", "arc-start", "arc/idea.md"),
            log_line("d", "abc1234", "joined"),
        ));
        assert!(arc_has_ended(&bare.paths, bare.root(), "d"));

        let routed = log_repo(&format!(
            "{}{}",
            log_line("d", "arc-start", "arc/idea.md"),
            log_line("d", "abc1234", "joined via card"),
        ));
        assert!(
            arc_has_ended(&routed.paths, routed.root(), "d"),
            "the join's note carries the route that landed it"
        );
    }

    #[test]
    fn a_name_restarted_after_a_terminal_line_has_not_ended() {
        let fixture = log_repo(&format!(
            "{}{}{}",
            log_line("d", "arc-start", "arc/idea.md"),
            log_line("d", "discarded", ""),
            log_line("d", "arc-start", "arc/next.md"),
        ));
        assert!(
            !arc_has_ended(&fixture.paths, fixture.root(), "d"),
            "`arc run <name>` reopens a discarded arc on its surviving documents"
        );
    }

    #[test]
    fn a_late_line_after_a_teardown_does_not_reopen_an_arc() {
        let fixture = log_repo(&format!(
            "{}{}{}",
            log_line("d", "arc-start", "arc/idea.md"),
            log_line("d", "discarded", ""),
            log_line("d", "note", "a straggler from the generation that ended"),
        ));
        assert!(arc_has_ended(&fixture.paths, fixture.root(), "d"));
    }

    #[test]
    fn a_live_arc_and_an_unknown_name_have_not_ended() {
        let fixture = log_repo(&format!(
            "{}{}",
            log_line("d", "arc-start", "arc/idea.md"),
            log_line("d", "created", "tugarc/d"),
        ));
        assert!(!arc_has_ended(&fixture.paths, fixture.root(), "d"));
        assert!(
            !arc_has_ended(&fixture.paths, fixture.root(), "never-mentioned"),
            "never having started is not having ended"
        );
    }

    #[test]
    fn another_arcs_teardown_never_ends_this_one() {
        let fixture = log_repo(&format!(
            "{}{}",
            log_line("d", "arc-start", "arc/idea.md"),
            log_line("other", "discarded", ""),
        ));
        assert!(!arc_has_ended(&fixture.paths, fixture.root(), "d"));
    }

    #[test]
    fn a_missing_log_ends_nothing() {
        let fixture = log_repo("");
        assert!(!arc_has_ended(&fixture.paths, fixture.root(), "d"));
    }

    #[test]
    fn a_later_step_start_demotes_a_built_arc() {
        let log = format!(
            "{}{}{}",
            log_line("d", "step-start", "1/9 Step 1: First"),
            log_line("d", "built", ""),
            log_line("d", "step-start", "2/9 Step 2: Second"),
        );
        let fixture = log_repo(&log);
        let found = read_declarations(&fixture.paths, fixture.root(), "d");
        assert_eq!(
            found.latest,
            Some(ArcDeclaration::Step {
                current: 2,
                total: 9
            })
        );
        assert_eq!(found.step, Some((2, 9)));
    }

    #[test]
    fn a_step_survives_a_later_mark_for_the_step_fields() {
        let log = format!(
            "{}{}",
            log_line("d", "step-done", "3/9 a4477d5"),
            log_line("d", "built", "debug instance up"),
        );
        let fixture = log_repo(&log);
        let found = read_declarations(&fixture.paths, fixture.root(), "d");
        assert_eq!(found.latest, Some(ArcDeclaration::Built));
        assert_eq!(found.step, Some((3, 9)));
    }

    #[test]
    fn a_step_start_carries_its_title_and_a_done_keeps_it() {
        let log = format!(
            "{}{}",
            log_line("d", "step-start", "3/9 Step 3: Wire the feed"),
            log_line("d", "step-done", "3/9 a4477d5"),
        );
        let fixture = log_repo(&log);
        let found = read_declarations(&fixture.paths, fixture.root(), "d");
        assert_eq!(found.step, Some((3, 9)));
        assert_eq!(
            found.step_title.as_deref(),
            Some("Wire the feed"),
            "the start's title survives the done's sha tail"
        );
    }

    #[test]
    fn a_declared_run_completes_when_its_final_step_is_done() {
        let log = format!(
            "{}{}{}{}{}",
            log_line("d", "run-through", "8"),
            log_line("d", "step-start", "6/15 Step 6: Sixth"),
            log_line("d", "step-done", "6/15 a4477d5"),
            log_line("d", "step-start", "7/15 Step 7: Seventh"),
            log_line("d", "step-done", "7/15 b5588e6"),
        );
        let fixture = log_repo(&log);
        let found = read_declarations(&fixture.paths, fixture.root(), "d");
        assert_eq!(found.run_through, Some(8));
        assert!(!found.step_in_flight);
        assert!(!found.run_complete, "step 7 of a run through 8 is not done");

        let log = format!(
            "{}{}",
            log,
            log_line("d", "step-start", "8/15 Step 8: Eighth"),
        );
        let fixture = log_repo(&log);
        let found = read_declarations(&fixture.paths, fixture.root(), "d");
        assert!(found.step_in_flight, "the final step is open, not finished");
        assert!(!found.run_complete);

        let log = format!("{}{}", log, log_line("d", "step-done", "8/15 c6699f7"));
        let fixture = log_repo(&log);
        let found = read_declarations(&fixture.paths, fixture.root(), "d");
        assert!(found.run_complete, "the declared selection finished");

        // A second run on the same arc re-declares and re-opens.
        let log = format!(
            "{}{}{}",
            log,
            log_line("d", "run-through", "12"),
            log_line("d", "step-start", "9/15 Step 9: Ninth"),
        );
        let fixture = log_repo(&log);
        let found = read_declarations(&fixture.paths, fixture.root(), "d");
        assert_eq!(found.run_through, Some(12));
        assert!(found.step_in_flight);
        assert!(!found.run_complete);
    }

    #[test]
    fn a_run_without_a_declaration_never_completes() {
        // Every generation whose log predates `--through`: steps done, no run
        // declared, so the completion arithmetic has nothing to compare against.
        let log = format!(
            "{}{}",
            log_line("d", "step-start", "1/2 Step 1: First"),
            log_line("d", "step-done", "1/2 a4477d5"),
        );
        let fixture = log_repo(&log);
        let found = read_declarations(&fixture.paths, fixture.root(), "d");
        assert_eq!(found.run_through, None);
        assert!(!found.run_complete);

        // And a run-through with no step declaration yet is not complete either.
        let fixture = log_repo(&log_line("d", "run-through", "3"));
        let found = read_declarations(&fixture.paths, fixture.root(), "d");
        assert_eq!(found.run_through, Some(3));
        assert!(!found.run_complete);
    }

    /// A `compact` line dates the arc and says nothing else. The readers are
    /// total by construction — `read_declarations` has a catch-all arm and
    /// `read_arc` reads only `arc-*` markers — so a new marker between two
    /// step declarations moves neither.
    #[test]
    fn a_compact_marker_moves_no_declaration_and_no_arc_fact() {
        let without = format!(
            "{}{}{}",
            log_line("d", "run-through", "2"),
            log_line("d", "step-start", "1/2 Step 1: First"),
            log_line("d", "step-done", "1/2 a4477d5"),
        );
        let with = format!(
            "{}{}{}{}",
            log_line("d", "run-through", "2"),
            log_line("d", "step-start", "1/2 Step 1: First"),
            log_line("d", "compact", "0.73 > 0.60"),
            log_line("d", "step-done", "1/2 a4477d5"),
        );

        let plain = log_repo(&without);
        let expected = read_declarations(&plain.paths, plain.root(), "d");
        let marked = log_repo(&with);
        assert_eq!(
            read_declarations(&marked.paths, marked.root(), "d"),
            expected
        );

        let arc_log = format!(
            "{}{}{}",
            log_line("d", "arc-start", "brief.md"),
            log_line("d", "compact", "0.73 > 0.60"),
            log_line("d", "arc-note", "compacted at 0.73 > 0.60"),
        );
        let fixture = log_repo(&arc_log);
        let record = crate::arc::read_arc(&fixture.paths, fixture.root(), "d").expect("an arc");
        assert_eq!(record.notes, vec!["compacted at 0.73 > 0.60".to_string()]);
        assert!(record.stages.is_empty());
    }

    /// The run's first step is latched from the declaration that opens it, and
    /// re-latched by the next `run-through` — so a second selection on one arc
    /// reports its own span rather than the first one's.
    #[test]
    fn the_run_latches_the_step_that_opened_it() {
        let first_run = format!(
            "{}{}{}",
            log_line("d", "run-through", "3"),
            log_line("d", "step-start", "1/10 Step 1: First"),
            log_line("d", "step-done", "1/10 a4477d5"),
        );
        let fixture = log_repo(&first_run);
        let found = read_declarations(&fixture.paths, fixture.root(), "d");
        assert_eq!(found.run_first, Some(1));
        assert_eq!(found.run_through, Some(3));

        // Later steps of the same run leave the latch alone.
        let first_run = format!(
            "{}{}",
            first_run,
            log_line("d", "step-start", "2/10 Step 2: Second"),
        );
        let fixture = log_repo(&first_run);
        assert_eq!(
            read_declarations(&fixture.paths, fixture.root(), "d").run_first,
            Some(1)
        );

        // A second selection re-declares, and the latch moves to its opener.
        let second_run = format!(
            "{}{}{}{}",
            first_run,
            log_line("d", "step-done", "2/10 b5588e6"),
            log_line("d", "run-through", "7"),
            log_line("d", "step-start", "5/10 Step 5: Fifth"),
        );
        let fixture = log_repo(&second_run);
        let found = read_declarations(&fixture.paths, fixture.root(), "d");
        assert_eq!(found.run_first, Some(5));
        assert_eq!(found.run_through, Some(7));

        // A generation that declared no run has nothing to latch onto.
        let fixture = log_repo(&log_line("d", "step-start", "1/2 Step 1: First"));
        assert_eq!(
            read_declarations(&fixture.paths, fixture.root(), "d").run_first,
            None
        );

        // Nor does the window between a run's declaration and its first step.
        let fixture = log_repo(&log_line("d", "run-through", "3"));
        assert_eq!(
            read_declarations(&fixture.paths, fixture.root(), "d").run_first,
            None
        );
    }

    /// The number every glanceable counter shows: position within the declared
    /// selection, not within the plan.
    #[test]
    fn the_run_fraction_counts_the_selection_not_the_plan() {
        // The case that opened this work: `Steps 1-3` of a ten-step plan.
        let log = format!(
            "{}{}",
            log_line("d", "run-through", "3"),
            log_line("d", "step-start", "1/10 Step 1: First"),
        );
        let fixture = log_repo(&log);
        let found = read_declarations(&fixture.paths, fixture.root(), "d");
        assert_eq!(found.step, Some((1, 10)), "the plan pair is still recorded");
        assert_eq!(run_fraction(&found), Some((1, 3)), "but the run counts 1/3");

        // A mid-plan run is run-relative: steps 5-7 with step 6 open is 2 of 3.
        let log = format!(
            "{}{}{}{}",
            log_line("d", "run-through", "7"),
            log_line("d", "step-start", "5/10 Step 5: Fifth"),
            log_line("d", "step-done", "5/10 a4477d5"),
            log_line("d", "step-start", "6/10 Step 6: Sixth"),
        );
        let fixture = log_repo(&log);
        assert_eq!(
            run_fraction(&read_declarations(&fixture.paths, fixture.root(), "d")),
            Some((2, 3))
        );

        // A finished selection holds its full fraction.
        let log = format!(
            "{}{}{}{}",
            log,
            log_line("d", "step-done", "6/10 b5588e6"),
            log_line("d", "step-start", "7/10 Step 7: Seventh"),
            log_line("d", "step-done", "7/10 c6699f7"),
        );
        let fixture = log_repo(&log);
        let found = read_declarations(&fixture.paths, fixture.root(), "d");
        assert!(found.run_complete);
        assert_eq!(run_fraction(&found), Some((3, 3)));

        // A one-step run — every arc fixture in the app-tests — is 1 of 1,
        // which is also the shape where run and plan agree.
        let log = format!(
            "{}{}",
            log_line("d", "run-through", "1"),
            log_line("d", "step-start", "1/1 Step 1: Only"),
        );
        let fixture = log_repo(&log);
        assert_eq!(
            run_fraction(&read_declarations(&fixture.paths, fixture.root(), "d")),
            Some((1, 1))
        );
    }

    /// Every shape the arithmetic cannot be trusted on degrades to `None`, so
    /// the display falls back to the plan's own counters ([P05]).
    #[test]
    fn an_untrustworthy_span_yields_no_run_fraction() {
        // No declared run at all — every log written before `--through`.
        let log = format!(
            "{}{}",
            log_line("d", "step-start", "1/2 Step 1: First"),
            log_line("d", "step-done", "1/2 a4477d5"),
        );
        let fixture = log_repo(&log);
        assert_eq!(
            run_fraction(&read_declarations(&fixture.paths, fixture.root(), "d")),
            None
        );

        // A run declared but not yet opened has no first step to measure from.
        let fixture = log_repo(&log_line("d", "run-through", "3"));
        assert_eq!(
            run_fraction(&read_declarations(&fixture.paths, fixture.root(), "d")),
            None
        );

        // A hand-edited log whose declaration order is reversed latches the
        // step before the run that should have cleared it, leaving `through`
        // behind `first`. Degrade, never panic.
        let log = format!(
            "{}{}",
            log_line("d", "step-start", "9/10 Step 9: Ninth"),
            log_line("d", "run-through", "3"),
        );
        let fixture = log_repo(&log);
        let found = read_declarations(&fixture.paths, fixture.root(), "d");
        assert_eq!(found.run_first, None, "the declaration cleared the latch");
        assert_eq!(run_fraction(&found), None);

        // And the same collision with the latch intact: `through` < `first`.
        let log = format!(
            "{}{}{}",
            log_line("d", "run-through", "3"),
            log_line("d", "step-start", "9/10 Step 9: Ninth"),
            log_line("d", "step-done", "9/10 a4477d5"),
        );
        let fixture = log_repo(&log);
        let found = read_declarations(&fixture.paths, fixture.root(), "d");
        assert_eq!(found.run_first, Some(9));
        assert_eq!(run_fraction(&found), None, "through 3 is before first 9");
    }

    #[test]
    fn a_terminal_line_resets_the_run_facts() {
        let log = format!(
            "{}{}{}{}",
            log_line("d", "run-through", "2"),
            log_line("d", "step-start", "2/2 Step 2: Second"),
            log_line("d", "step-done", "2/2 a4477d5"),
            log_line("d", "a4477d5", "joined via card"),
        );
        let fixture = log_repo(&log);
        let found = read_declarations(&fixture.paths, fixture.root(), "d");
        assert_eq!(found.run_through, None);
        assert_eq!(found.run_first, None);
        assert!(!found.run_complete);
        assert!(!found.step_in_flight);
        assert_eq!(run_fraction(&found), None);
    }

    #[test]
    fn a_bare_step_start_reads_as_untitled() {
        let fixture = log_repo(&log_line("d", "step-start", "4/9"));
        let found = read_declarations(&fixture.paths, fixture.root(), "d");
        assert_eq!(found.step, Some((4, 9)));
        assert_eq!(found.step_title, None);
    }

    #[test]
    fn a_withdrawal_closes_the_run_as_a_completion_does() {
        let log = format!(
            "{}{}{}{}",
            log_line("d", "run-through", "8"),
            log_line("d", "step-start", "7/8 Step 7: Seventh"),
            log_line("d", "step-done", "7/8 a4477d5"),
            log_line("d", "step-withdrawn", "8/8 Step 8: Eighth"),
        );
        let fixture = log_repo(&log);
        let found = read_declarations(&fixture.paths, fixture.root(), "d");
        assert!(
            found.run_complete,
            "an arc whose final selected step was withdrawn is joinable, not wedged"
        );
        assert!(!found.step_in_flight);
        assert_eq!(
            found.latest,
            Some(ArcDeclaration::Step {
                current: 8,
                total: 8
            })
        );
    }

    #[test]
    fn a_withdrawal_leaves_the_runs_span_alone() {
        let log = format!(
            "{}{}{}{}",
            log_line("d", "run-through", "8"),
            log_line("d", "step-start", "7/8 Step 7: Seventh"),
            log_line("d", "step-withdrawn", "7/8 Step 7: Seventh"),
            log_line("d", "step-start", "8/8 Step 8: Eighth"),
        );
        let fixture = log_repo(&log);
        let found = read_declarations(&fixture.paths, fixture.root(), "d");
        assert_eq!(
            found.run_first,
            Some(7),
            "the withdrawal is still the run's opener"
        );
        assert!(found.step_in_flight, "step 8 is open");
        assert!(!found.run_complete);
    }

    #[test]
    fn a_withdrawal_after_a_terminal_line_starts_a_fresh_generation() {
        let log = format!(
            "{}{}{}{}{}",
            log_line("d", "run-through", "2"),
            log_line("d", "step-start", "2/2 Step 2: Second"),
            log_line("d", "step-done", "2/2 a4477d5"),
            log_line("d", "a4477d5", "joined via card"),
            log_line("d", "step-withdrawn", "1/4 Step 1: First"),
        );
        let fixture = log_repo(&log);
        let found = read_declarations(&fixture.paths, fixture.root(), "d");
        assert_eq!(
            found.run_through, None,
            "the joined run's selection is gone"
        );
        assert_eq!(found.run_first, None);
        assert!(!found.run_complete, "no selection, so nothing to complete");
        assert_eq!(
            found.step,
            Some((1, 4)),
            "the fresh generation's own declaration stands"
        );
    }

    #[test]
    fn a_reused_name_inherits_nothing_across_a_terminal_line() {
        for terminal in [
            log_line("d", "discarded", ""),
            log_line("d", "discarded", "via cli"),
            // The historical spelling. Every arc log written before the verb
            // was renamed carries it, and the log is never rewritten, so this
            // arm is read forever.
            log_line("d", "released", ""),
            log_line("d", "released", "via cli"),
            log_line("d", "a4477d5", "joined"),
            // The route-suffixed note. A join recorded this way must still end
            // the generation; matching the note by equality instead of prefix
            // would leave the reused name carrying everything above.
            log_line("d", "a4477d5", "joined via card"),
            log_line("d", "a4477d5", "joined via cli"),
        ] {
            let log = format!(
                "{}{}{}{}",
                log_line("d", "step-done", "9/9 a4477d5"),
                log_line("d", "audited", ""),
                terminal,
                log_line("d", "abc1234", "a fresh round on the reused name"),
            );
            let fixture = log_repo(&log);
            let found = read_declarations(&fixture.paths, fixture.root(), "d");
            assert_eq!(
                ArcDeclarations {
                    last_activity: None,
                    ..found.clone()
                },
                ArcDeclarations::default(),
                "a new generation starts undeclared"
            );
            assert!(
                found.last_activity.is_some(),
                "but the round after the terminal line still dates the arc"
            );
        }
    }

    #[test]
    fn a_logs_newest_line_dates_the_arc() {
        let log = format!(
            "{}{}{}",
            log_line_at("2026-08-10T09:00:00Z", "d", "created", ""),
            log_line_at(
                "2026-08-11T09:00:00Z",
                "d",
                "step-start",
                "1/2 Step 1: First"
            ),
            log_line_at("2026-08-12T09:00:00Z", "d", "built", ""),
        );
        let fixture = log_repo(&log);
        assert_eq!(
            read_declarations(&fixture.paths, fixture.root(), "d")
                .last_activity
                .as_deref(),
            Some("2026-08-12T09:00:00Z"),
        );
    }

    #[test]
    fn a_terminal_line_resets_the_date() {
        let log = format!(
            "{}{}{}",
            log_line_at("2026-08-10T09:00:00Z", "d", "step-done", "2/2 a4477d5"),
            log_line_at("2026-08-11T09:00:00Z", "d", "released", ""),
            log_line_at("2026-08-12T09:00:00Z", "d", "created", ""),
        );
        let fixture = log_repo(&log);
        assert_eq!(
            read_declarations(&fixture.paths, fixture.root(), "d")
                .last_activity
                .as_deref(),
            Some("2026-08-12T09:00:00Z"),
            "the new generation's own age, not the released one's",
        );
    }

    #[test]
    fn a_arc_with_no_surviving_lines_has_no_date() {
        let log = format!(
            "{}{}",
            log_line("d", "built", ""),
            log_line("d", "released", ""),
        );
        let fixture = log_repo(&log);
        assert_eq!(
            read_declarations(&fixture.paths, fixture.root(), "d").last_activity,
            None
        );
    }

    #[test]
    fn a_created_marker_does_not_move_the_stage() {
        let fixture = log_repo(&log_line_at("2026-08-10T09:00:00Z", "d", "created", ""));
        let found = read_declarations(&fixture.paths, fixture.root(), "d");
        assert_eq!(found.latest, None, "a birth record is not a declaration");
        assert_eq!(found.step, None);
        assert_eq!(
            found.last_activity.as_deref(),
            Some("2026-08-10T09:00:00Z"),
            "but it does date the arc",
        );
    }

    #[test]
    fn an_unparseable_step_note_is_skipped() {
        let log = format!(
            "{}{}",
            log_line("d", "step-start", "1/9 Step 1: First"),
            log_line("d", "step-start", "nonsense"),
        );
        let fixture = log_repo(&log);
        let found = read_declarations(&fixture.paths, fixture.root(), "d");
        assert_eq!(found.step, Some((1, 9)), "the garbage note is ignored");
    }

    #[test]
    fn another_arcs_declarations_never_leak_in() {
        let log = format!(
            "{}{}",
            log_line("other", "audited", ""),
            log_line("d", "step-start", "1/2 Step 1: First"),
        );
        let fixture = log_repo(&log);
        assert_eq!(
            read_declarations(&fixture.paths, fixture.root(), "other").latest,
            Some(ArcDeclaration::Audited)
        );
        assert_eq!(
            read_declarations(&fixture.paths, fixture.root(), "d").latest,
            Some(ArcDeclaration::Step {
                current: 1,
                total: 2
            })
        );
    }

    #[test]
    fn the_writers_round_trip_through_the_reader() {
        let fixture = log_repo("");
        let root = fixture.root();
        append_step_declaration(
            &fixture.paths,
            root,
            "d",
            StepPhase::Start,
            2,
            8,
            "Step 2: Second",
        )
        .unwrap();
        assert_eq!(
            read_declarations(&fixture.paths, root, "d").latest,
            Some(ArcDeclaration::Step {
                current: 2,
                total: 8
            })
        );
        append_mark_declaration(&fixture.paths, root, "d", MarkStage::Built, "").unwrap();
        assert_eq!(
            read_declarations(&fixture.paths, root, "d").latest,
            Some(ArcDeclaration::Built)
        );
        append_mark_declaration(&fixture.paths, root, "d", MarkStage::Audited, "good shape")
            .unwrap();
        assert_eq!(
            read_declarations(&fixture.paths, root, "d").latest,
            Some(ArcDeclaration::Audited)
        );
    }

    #[test]
    fn test_validate_arc_name_valid() {
        assert!(validate_arc_name("ab").is_ok());
        assert!(validate_arc_name("login-page").is_ok());
        assert!(validate_arc_name("fix-bug").is_ok());
        assert!(validate_arc_name("test-123").is_ok());
        assert!(validate_arc_name("a1").is_ok());
    }

    #[test]
    fn test_validate_arc_name_invalid() {
        // Too short
        assert!(validate_arc_name("a").is_err());

        // Reserved words
        assert!(validate_arc_name("discard").is_err());
        assert!(validate_arc_name("release").is_err());
        assert!(validate_arc_name("join").is_err());
        assert!(validate_arc_name("status").is_err());

        // Uppercase
        assert!(validate_arc_name("Login-Page").is_err());

        // Special chars
        assert!(validate_arc_name("login_page").is_err());
        assert!(validate_arc_name("login.page").is_err());

        // Leading hyphen
        assert!(validate_arc_name("-login").is_err());

        // Trailing hyphen
        assert!(validate_arc_name("login-").is_err());

        // Starts with digit
        assert!(validate_arc_name("1login").is_err());
    }

    // ── the audit's gate on the join ─────────────────────────────────────

    /// One set of declarations that arms three different ways with the wheel
    /// stopped, so each assertion below is about the gate rather than about
    /// the fixture.
    fn armed_three_ways(latest: Option<ArcDeclaration>) -> ArcDeclarations {
        ArcDeclarations {
            latest,
            step: Some((8, 15)),
            run_through: Some(8),
            run_complete: true,
            audited_at: matches!(latest, Some(ArcDeclaration::Audited)).then(audited_here),
            ..ArcDeclarations::default()
        }
    }

    const HEAD: &str = "1111111111111111111111111111111111111111";
    const BASE: &str = "2222222222222222222222222222222222222222";

    /// The pair an audit made here would carry.
    fn audited_here() -> AuditedPair {
        AuditedPair {
            head: HEAD.to_owned(),
            base: BASE.to_owned(),
        }
    }

    /// The live tips when nothing has moved since the audit.
    fn here() -> ArcTips {
        ArcTips {
            head: Some(HEAD.to_owned()),
            base: Some(BASE.to_owned()),
        }
    }

    /// **A live wheel arms on nothing, not even `audited`.** The implement
    /// stage declares `built` itself, and the audit — a stage that commits
    /// fixup rounds by design — runs after it. An offer standing over that
    /// window is an offer to land work a stage is still changing, which is
    /// what the Changes shade did for the length of one audit. And the
    /// audit's mark is written mid-turn, before `arc-done`: a join pressed
    /// between the two landed the work while the wheel was still live, and
    /// the wheel re-seated an audit over an empty copy of the arc.
    #[test]
    fn a_live_wheel_never_arms_the_join() {
        assert!(
            !join_ready(
                3,
                false,
                false,
                &armed_three_ways(None),
                true,
                WheelReading::Live,
                &here()
            ),
            "a finished run is recorded but not yet offered"
        );
        assert!(
            !join_ready(
                3,
                false,
                false,
                &armed_three_ways(Some(ArcDeclaration::Built)),
                true,
                WheelReading::Live,
                &here()
            ),
            "and neither is `built`, which the implement stage declares itself"
        );
        assert!(
            !join_ready(
                3,
                false,
                false,
                &armed_three_ways(Some(ArcDeclaration::Audited)),
                true,
                WheelReading::Live,
                &here()
            ),
            "nor a current `audited` mark, until `arc-done` ends the wheel"
        );
        // The same mark is ready the moment the wheel is no longer live.
        for wheel in [WheelReading::Stopped, WheelReading::Off] {
            assert!(
                join_ready(
                    3,
                    false,
                    false,
                    &armed_three_ways(Some(ArcDeclaration::Audited)),
                    true,
                    wheel,
                    &here()
                ),
                "{wheel:?}"
            );
        }
    }

    /// **A wheel that is off restores every arm, verbatim.** No record or a
    /// done record: the same declarations the gate refuses above answer
    /// exactly as they did before the gate existed.
    /// The plan-less arm is included because it is the one that does not go
    /// through `latest` at all.
    #[test]
    fn a_wheel_that_is_off_restores_every_arm() {
        for latest in [
            None,
            Some(ArcDeclaration::Built),
            Some(ArcDeclaration::Audited),
        ] {
            assert!(
                join_ready(
                    3,
                    false,
                    false,
                    &armed_three_ways(latest),
                    true,
                    WheelReading::Off,
                    &here()
                ),
                "{latest:?} arms with no live wheel over it"
            );
        }
        // The plan-less arm: every committed round is itself the unit of work.
        assert!(join_ready(
            1,
            false,
            false,
            &ArcDeclarations::default(),
            false,
            WheelReading::Off,
            &here()
        ));
        // And under a live wheel it is refused like everything else.
        assert!(!join_ready(
            1,
            false,
            false,
            &ArcDeclarations::default(),
            false,
            WheelReading::Live,
            &here()
        ));
    }

    /// **A stopped wheel never arms the join until the audit marks.** The
    /// stop means the audit did not mark, whoever stopped it and whichever
    /// stage the stop names: `run_complete` is true because the implement
    /// stage closed every step, and that is exactly the arm a stop before the
    /// audit used to fall back to — offering, as *ready*, a tree nothing
    /// audited. Only the audit's own declaration answers; the stop's stage
    /// and reason do not.
    #[test]
    fn a_stopped_wheel_is_not_ready_until_audited() {
        assert!(
            !join_ready(
                3,
                false,
                false,
                &armed_three_ways(None),
                true,
                WheelReading::Stopped,
                &here()
            ),
            "a finished run stopped at the seam before its audit is unaudited, not ready"
        );
        assert!(
            !join_ready(
                3,
                false,
                false,
                &armed_three_ways(Some(ArcDeclaration::Built)),
                true,
                WheelReading::Stopped,
                &here()
            ),
            "`built` is the implement stage's word and does not stand in for the audit's"
        );
        assert!(join_ready(
            3,
            false,
            false,
            &armed_three_ways(Some(ArcDeclaration::Audited)),
            true,
            WheelReading::Stopped,
            &here()
        ));
        // The plan-less arm is behind the same gate: a stop on a wheel-driven
        // arc with no steps is still an arc nothing audited.
        assert!(!join_ready(
            1,
            false,
            false,
            &ArcDeclarations::default(),
            false,
            WheelReading::Stopped,
            &here()
        ));
    }

    // ── the audit is relative to a head and a base ───────────────────────

    /// **Ready is derived from the audited pair, not latched from the mark.**
    /// Fresh is ready; a base that moved, or a head that moved because a
    /// round landed after the audit, is audit-stale and not ready — under a
    /// stopped wheel and an off one alike, since a finished arc reads `Off`
    /// the moment its record goes done. A live wheel is never ready, fresh or
    /// stale.
    #[test]
    fn an_audit_is_ready_only_while_its_pair_stands() {
        let audited = armed_three_ways(Some(ArcDeclaration::Audited));
        let base_moved = ArcTips {
            base: Some("3333333333333333333333333333333333333333".to_owned()),
            ..here()
        };
        let head_moved = ArcTips {
            head: Some("4444444444444444444444444444444444444444".to_owned()),
            ..here()
        };
        for wheel in [WheelReading::Live, WheelReading::Stopped, WheelReading::Off] {
            assert_eq!(
                join_ready(3, false, false, &audited, true, wheel, &here()),
                wheel != WheelReading::Live,
                "{wheel:?}: fresh"
            );
            assert!(
                !join_ready(3, false, false, &audited, true, wheel, &base_moved),
                "{wheel:?}: the base moved after the audit"
            );
            assert!(
                !join_ready(3, false, false, &audited, true, wheel, &head_moved),
                "{wheel:?}: a round landed after the audit"
            );
        }
        assert!(!audit_stale(&audited, &here()));
        assert!(audit_stale(&audited, &base_moved));
        assert!(audit_stale(&audited, &head_moved));
        // A tip that cannot be read vouches for nothing.
        assert!(audit_stale(&audited, &ArcTips::default()));
        // Not audited at all is not audit-stale: there is no audit to go stale.
        assert!(!audit_stale(
            &armed_three_ways(Some(ArcDeclaration::Built)),
            &base_moved
        ));
    }

    /// **A pair-less mark is stale.** An `audited` line written before the
    /// pair existed cannot say what it was relative to, so readiness cannot
    /// be derived from it — even with the wheel off, where the other arms
    /// would have called a finished run ready.
    #[test]
    fn a_pair_less_audited_mark_is_stale() {
        let legacy = ArcDeclarations {
            audited_at: None,
            ..armed_three_ways(Some(ArcDeclaration::Audited))
        };
        for wheel in [WheelReading::Live, WheelReading::Stopped, WheelReading::Off] {
            assert!(
                !join_ready(3, false, false, &legacy, true, wheel, &here()),
                "{wheel:?}"
            );
        }
        assert!(audit_stale(&legacy, &here()));
    }

    /// **Only a base move is the machine's to answer.** A stale audit whose
    /// head still stands went stale on the base alone; a round after the
    /// audit, a pair-less mark, or an unreadable head is new work to read.
    #[test]
    fn a_base_only_staleness_is_told_apart_from_a_round() {
        let audited = armed_three_ways(Some(ArcDeclaration::Audited));
        let base_moved = ArcTips {
            base: Some("3333333333333333333333333333333333333333".to_owned()),
            ..here()
        };
        let head_moved = ArcTips {
            head: Some("4444444444444444444444444444444444444444".to_owned()),
            ..base_moved.clone()
        };
        assert!(audit_stale_on_base_only(&audited, &base_moved));
        assert!(!audit_stale_on_base_only(&audited, &here()), "not stale");
        assert!(!audit_stale_on_base_only(&audited, &head_moved));
        assert!(!audit_stale_on_base_only(
            &audited,
            &ArcTips {
                head: None,
                ..base_moved.clone()
            }
        ));
        let legacy = ArcDeclarations {
            audited_at: None,
            ..audited
        };
        assert!(!audit_stale_on_base_only(&legacy, &base_moved));
    }

    /// The `audited` note is read strictly: the pair must open the note as
    /// two shas around `onto`, so a free-text note from before the pair is
    /// not half-believed.
    #[test]
    fn the_audited_note_carries_its_pair() {
        let pair = audited_here();
        assert_eq!(
            parse_audited_note(&audited_note(&pair, "")),
            Some(pair.clone())
        );
        assert_eq!(
            parse_audited_note(&audited_note(&pair, "good shape")),
            Some(pair.clone())
        );
        assert_eq!(
            audited_note(&pair, "good shape"),
            format!("{HEAD} onto {BASE} · good shape")
        );
        assert_eq!(parse_audited_note("good shape"), None);
        assert_eq!(parse_audited_note("replayed onto main"), None);
        assert_eq!(parse_audited_note(""), None);
        assert_eq!(parse_audited_note(&format!("{HEAD} onto")), None);
    }

    /// The fold keeps the latest mark's pair, and a later pair-less mark
    /// clears an earlier one rather than inheriting it.
    #[test]
    fn the_latest_audited_line_owns_the_pair() {
        let first = audited_note(&audited_here(), "");
        let fixture = log_repo(&format!(
            "{}{}",
            log_line("d", "audited", &first),
            log_line("d", "audited", "good shape"),
        ));
        let found = read_declarations(&fixture.paths, fixture.root(), "d");
        assert_eq!(found.latest, Some(ArcDeclaration::Audited));
        assert_eq!(found.audited_at, None);

        let fixture = log_repo(&log_line("d", "audited", &first));
        let found = read_declarations(&fixture.paths, fixture.root(), "d");
        assert_eq!(found.audited_at, Some(audited_here()));
    }

    /// The reading, from the record: a stop in any stage reads `Stopped`, and
    /// only no record or a done one reads `Off`.
    #[test]
    fn the_wheel_reading_is_the_records() {
        use crate::arc::{ArcRecord, ArcStage};
        let record = |stopped: Option<(ArcStage, &str)>, done: bool| ArcRecord {
            arc: "x".to_owned(),
            document: None,
            kind: None,
            plan: None,
            stages: Vec::new(),
            notes: Vec::new(),
            limit: None,
            asked_choices: Vec::new(),
            asked: Default::default(),
            answer: None,
            stopped: stopped.map(|(stage, why)| (stage, why.to_owned())),
            last_stop: None,
            stopping: None,
            resume: None,
            dispatched: None,
            owner: None,
            done,
            last_activity: None,
        };
        assert_eq!(WheelReading::of(None), WheelReading::Off);
        let live = record(None, false);
        assert_eq!(WheelReading::of(Some(&live)), WheelReading::Live);
        let done = record(None, true);
        assert_eq!(WheelReading::of(Some(&done)), WheelReading::Off);
        let stopped_early = record(Some((ArcStage::Implement, "stopped by user")), false);
        assert_eq!(
            WheelReading::of(Some(&stopped_early)),
            WheelReading::Stopped,
            "a stop before the audit is a stop: the audit did not mark"
        );
        let stopped_in_audit = record(Some((ArcStage::Audit, "stopped by user")), false);
        assert_eq!(
            WheelReading::of(Some(&stopped_in_audit)),
            WheelReading::Stopped,
            "and a person's stop reads the same: the audit did not mark"
        );
    }

    /// **A hand-driven arc is untouched.** It has no arc record, so its
    /// callers read `WheelReading::Off` and it never meets the gate. This
    /// is the arm that would make the fix a worse regression than the defect
    /// if it ever drifted.
    #[test]
    fn a_hand_driven_arc_is_untouched() {
        let marked = ArcDeclarations {
            latest: Some(ArcDeclaration::Built),
            step: Some((8, 15)),
            ..ArcDeclarations::default()
        };
        assert!(join_ready(
            3,
            false,
            false,
            &marked,
            true,
            WheelReading::Off,
            &here()
        ));
        // The three early refusals still come first, wheel or no wheel.
        assert!(!join_ready(
            0,
            false,
            false,
            &marked,
            true,
            WheelReading::Off,
            &here()
        ));
        assert!(!join_ready(
            3,
            true,
            false,
            &marked,
            true,
            WheelReading::Off,
            &here()
        ));
        assert!(!join_ready(
            3,
            false,
            true,
            &marked,
            true,
            WheelReading::Off,
            &here()
        ));
    }
}
