//! Ending an arc without landing it: `discard`, the hand-back of uncommitted work
//! to the base, and deleting a branchless arc's documents.

use serde::Serialize;
use std::path::Path;
use tugcore::instance::Paths;

use super::{
    BaseDirtPath, base_working_set_dirt, branch_exists, branch_name, documents_dir, git_output,
    main_repo_root, reconcile_branches, remove_arc_worktree, worktree_path,
};
use crate::error::ArcError;
use crate::log::{append_arc_log_by, validate_arc_name};

/// Outcome of [`discard_in`].
#[derive(Debug, Clone, Serialize)]
pub struct DiscardOutcome {
    pub name: String,
    /// The documents directory a discard left standing ([P11]). A discarded
    /// arc's brief and plan are the only trace of decisions the user may
    /// return to, so discard keeps them and names where they are. Absent when
    /// the arc had no documents.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub documents_kept: Option<String>,
    /// The worktree's uncommitted work handed back to the base checkout before
    /// teardown ([P08]) — the inverse of `create --carry`, and not limited to
    /// what arrived that way.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub work_restored: Vec<String>,
    pub warnings: Vec<String>,
}

/// Outcome of [`delete_documents_in`].
#[derive(Debug, Clone, Serialize)]
pub struct DeleteDocumentsOutcome {
    pub name: String,
    /// The directory that was removed. Absent when there was nothing there —
    /// a delete of documents that are already gone is a state, not an error.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub removed: Option<String>,
    /// The file names the directory held, read before the removal so the
    /// receipt can say what went. `.tug/` is excluded from git, so the copy
    /// the archive kept is the only one: `tugtool arc show <name> --document
    /// <kind>` reads it back.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub files: Vec<String>,
    /// The archive entry the documents were kept as, before the directory
    /// was removed. Absent exactly when `removed` is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub archived: Option<String>,
}

/// Delete an arc's documents directory — `.tug/arcs/<name>/` — and nothing
/// else. No branch, no worktree, no arc-log teardown ([B05]). The documents
/// are archived first ([`crate::archive`]), so the working directory goes and
/// the record stays; an archive that fails is an error and removes nothing.
///
/// **This is not a discard, and must never route through one.** `discard` is
/// about a branch and a worktree, keeps the documents on purpose ([P11]), and
/// refuses outright for a name that has neither — which is exactly the case
/// this verb exists for: a discarded arc, or a door abandoned before it cut a
/// branch, leaves a documents directory that nothing else can remove. Keeping
/// the two distinct is what stops the destructive teardown path from
/// acquiring a second meaning.
///
/// An arc that still has a branch or a worktree is refused by name: those are
/// the arc's own, `discard` is the verb that ends them, and deleting the brief
/// out from under a running arc would strand it. A directory that is not there
/// reports `removed: None` and succeeds, so a double press is quiet.
pub fn delete_documents_in(
    paths: &Paths,
    repo_root: &Path,
    name: &str,
) -> Result<DeleteDocumentsOutcome, ArcError> {
    validate_arc_name(name).map_err(ArcError::InvalidName)?;

    let branch = branch_name(name);
    if branch_exists(repo_root, &branch) {
        return Err(ArcError::Refused(format!(
            "arc '{name}' still has the branch {branch}; `tugtool arc discard {name}` ends an arc"
        )));
    }
    if worktree_path(repo_root, name).exists() {
        return Err(ArcError::Refused(format!(
            "arc '{name}' still has a worktree; `tugtool arc discard {name}` ends an arc"
        )));
    }

    let dir = documents_dir(repo_root, name);
    if !dir.is_dir() {
        return Ok(DeleteDocumentsOutcome {
            name: name.to_string(),
            removed: None,
            files: Vec::new(),
            archived: None,
        });
    }

    let mut files: Vec<String> = std::fs::read_dir(&dir)
        .map_err(|e| ArcError::io(format!("cannot read {}", dir.display()), &dir, e))?
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .collect();
    files.sort();

    let (fate, join_sha) = documents_fate(paths, repo_root, name);
    let entry =
        crate::archive::archive_documents(paths, repo_root, name, fate, join_sha.as_deref(), None)?;

    std::fs::remove_dir_all(&dir)
        .map_err(|e| ArcError::io(format!("cannot delete {}", dir.display()), &dir, e))?;

    Ok(DeleteDocumentsOutcome {
        name: name.to_string(),
        removed: Some(dir.display().to_string()),
        files,
        archived: Some(entry.dir.display().to_string()),
    })
}

/// How the arc whose paperwork is being deleted ended, as its newest
/// generation in the arc log records it: `discarded` when that generation
/// ended in a discard (or its historical spelling, `released`), `joined` with
/// the squash's sha when it ended in a join whose archive did not take the
/// documents, and `abandoned` otherwise — a door that never cut a branch, or a
/// name the log never heard of. The walk is [`crate::log::arc_fates`]'s, which
/// omits exactly the names whose newest generation was discarded.
fn documents_fate(
    paths: &Paths,
    repo_root: &Path,
    name: &str,
) -> (crate::archive::ArchiveFate, Option<String>) {
    use crate::archive::ArchiveFate;
    let path = tugtool_core::paths::arc_log_path_at(paths, repo_root);
    let text = std::fs::read_to_string(&path).unwrap_or_default();
    match crate::log::arc_fates(&text).remove(name) {
        Some(crate::log::ArcFate::Joined { sha }) => (ArchiveFate::Joined, Some(sha)),
        Some(crate::log::ArcFate::Live) => (ArchiveFate::Abandoned, None),
        None if crate::log::generation_started_at(&text, name).is_some() => {
            (ArchiveFate::Discarded, None)
        }
        None => (ArchiveFate::Abandoned, None),
    }
}

/// Whether a discard of `name` is part-way through its teardown: its op is
/// open, and the arc it was opened on is still the one the branch names.
///
/// A discard records its op before it removes the worktree and deletes the
/// branch, and writes `discarded` only after both, so for that whole window
/// the arc's record still reads live while its seat is going. A reader that
/// would seat a stage or write a line stands down here, as it does for a
/// join ([`super::join_in_flight`]).
///
/// The op's `tugid` must match the branch's, so an open op a crash left
/// behind on an earlier arc of the same name never parks a later one. Once
/// the branch is deleted it has no `tugid` to compare, and the arc log
/// answers instead: an open discard with no branch is this one's tail,
/// between the delete and the line, only while the log has neither ended the
/// arc nor started it again since the op was recorded. A discard can leave
/// its op open for good — the process dies in the teardown, or the op's
/// completion fails after `discarded` is written — and an arc opened on the
/// name afterwards has no branch until its first seat is made. Read as the
/// old discard's tail it would be parked on every tick, with no stop and no
/// receipt, so a later `arc-start` or a terminal line retires the op here.
pub fn discard_in_flight(paths: &Paths, repo: &Path, name: &str) -> bool {
    let repo = main_repo_root(repo);
    let Some(op) =
        crate::oplog::newest_incomplete(paths, &repo, name, crate::oplog::OpVerb::Discard)
    else {
        return false;
    };
    match super::git::config_get(&repo, &super::tugid_config_key(name)) {
        None => !ended_or_restarted_since(paths, &repo, name, &op.recorded_at),
        Some(id) => op.before.config.tugid.as_deref() == Some(id.as_str()),
    }
}

/// Whether the arc log says `name` ended, or was started again, after
/// `since` — an ISO stamp from the same clock the log's lines carry, so the
/// two compare as text. A log that cannot be read, or never names the arc,
/// says neither.
fn ended_or_restarted_since(paths: &Paths, repo: &Path, name: &str, since: &str) -> bool {
    let path = tugtool_core::paths::arc_log_path_at(paths, repo);
    let text = std::fs::read_to_string(&path).unwrap_or_default();
    text.lines()
        .filter_map(crate::log::split_log_line)
        .filter(|(stamp, arc, _, _)| *arc == name && *stamp >= since)
        .any(|(_, _, marker, note)| marker == "arc-start" || crate::log::is_terminal(marker, note))
}

/// Release an arc in `repo_root`: tear down its worktree + branch without
/// merging.
pub fn discard_in(
    paths: &Paths,
    repo_root: &Path,
    name: &str,
    origin: Option<&str>,
) -> Result<DiscardOutcome, ArcError> {
    discard_inner(
        paths,
        repo_root,
        name,
        origin,
        true,
        &crate::work_log::By::none(),
    )
}

/// [`discard_in`], naming `by` as the session that discarded the arc on the
/// work-log line the discard leaves.
pub fn discard_in_by(
    paths: &Paths,
    repo_root: &Path,
    name: &str,
    origin: Option<&str>,
    by: &crate::work_log::By,
) -> Result<DiscardOutcome, ArcError> {
    discard_inner(paths, repo_root, name, origin, true, by)
}

/// Discard an arc an **agent** made, handing nothing back to the base checkout
/// ([P09]).
///
/// The hand-back exists to protect a *user's* carried work: `create --carry`
/// moves uncommitted bytes into the worktree, so the worktree holds the only
/// copy and teardown would destroy it. Everything in an abandoned agent's
/// worktree belongs to a process nobody watched, and restoring it onto the
/// user's checkout is not a courtesy — it is an edit the user did not make.
///
/// The whole apparatus is skipped, not merely its copy step, and that is the
/// load-bearing part. [`working_set_hand_back`] runs *before* anything is
/// written and **refuses the entire discard** when the base holds its own
/// uncommitted edit to a path the worktree also changed. For a `--carry` arc
/// that refusal is the right protection; for an agent's arc it is a leak
/// wearing a message, because the discard fails, the worktree survives, and
/// the next firing meets an arc that already exists. And
/// [`apply_hand_back`] **deletes** base files for every entry in
/// `hand.deletions`, so an agent that removed a file is one hand-back away
/// from removing it from the user's checkout. One skip closes both.
pub fn discard_agent_arc_in(
    paths: &Paths,
    repo_root: &Path,
    name: &str,
    origin: Option<&str>,
) -> Result<DiscardOutcome, ArcError> {
    discard_inner(
        paths,
        repo_root,
        name,
        origin,
        false,
        &crate::work_log::By::none(),
    )
}

fn discard_inner(
    paths: &Paths,
    repo_root: &Path,
    name: &str,
    origin: Option<&str>,
    hand_back: bool,
    by: &crate::work_log::By,
) -> Result<DiscardOutcome, ArcError> {
    let repo_root = main_repo_root(repo_root);
    let mut warnings = Vec::new();
    reconcile_branches(paths, &repo_root, &mut warnings);
    let branch = branch_name(name);
    let worktree = worktree_path(&repo_root, name);

    if !branch_exists(&repo_root, &branch) && !worktree.exists() {
        // An arc that exists only as an arc record — an arc that stopped
        // before its devise stage created anything — has no branch or
        // worktree to tear down, but it has a record a later `arc run` under
        // the name would resume into. Discard ends that record the way it
        // ends an arc's: with the terminal marker.
        if crate::arc::read_arc(paths, &repo_root, name).is_some() {
            append_arc_log_by(
                paths,
                &repo_root,
                name,
                "discarded",
                &origin.map_or(String::new(), |o| format!("via {o}")),
                by,
            )
            .map_err(|e| ArcError::arc_log(paths, &repo_root, e))?;
            return Ok(DiscardOutcome {
                name: name.to_string(),
                documents_kept: documents_dir(&repo_root, name)
                    .is_dir()
                    .then(|| documents_dir(&repo_root, name).display().to_string()),
                work_restored: Vec::new(),
                warnings: vec![
                    "no branch or worktree existed; the arc's record was ended".to_string(),
                ],
            });
        }
        return Err(ArcError::NotFound {
            name: name.to_string(),
        });
    }

    // The worktree's uncommitted work has the same shape of problem as the
    // plan, one level up: `create --carry` moves work here and leaves it
    // uncommitted by design, so the worktree holds the only copy of it and
    // teardown would destroy it. Check for the one case that cannot be resolved
    // — the base has since acquired its own edit to the same path — before
    // anything at all has moved, so a refused discard changes nothing ([P08]).
    //
    // An agent's arc reaches none of this ([P09]): the read itself is what
    // refuses, so the mode skips the read rather than the copy.
    let hand = hand_back.then(|| working_set_hand_back(&repo_root, &worktree));
    if let Some(hand) = &hand
        && !hand.conflicts.is_empty()
    {
        return Err(ArcError::Refused(format!(
            "Cannot discard '{name}': the base checkout has its own uncommitted changes to \
             {}, which the arc also changed without committing. Handing the arc's work back \
             would overwrite yours, so the arc is left standing. Commit or stash the base \
             changes, then discard again.",
            hand.conflicts.join(", ")
        )));
    }

    // Everything above this line refuses without touching anything, so the
    // record starts here — at the first write, with the branch still standing
    // and its config still readable.
    let op_seq = match crate::oplog::capture_before(&repo_root, name) {
        Ok(before) => {
            let tips = crate::oplog::tips_of(&before);
            crate::oplog::record_begin(
                paths,
                &repo_root,
                crate::oplog::OpVerb::Discard,
                name,
                before,
                &tips,
            )
            .map_err(|e| e.context("cannot record the discard in the op log"))?
        }
        Err(e) => {
            return Err(e.context("cannot record the discard in the op log"));
        }
    };

    let work_restored = match &hand {
        Some(hand) => apply_hand_back(&repo_root, &worktree, hand, &mut warnings),
        None => Vec::new(),
    };

    // Reap the arc's tmux/app and remove its worktree robustly (see
    // `remove_arc_worktree` for the "Directory not empty" race this avoids).
    remove_arc_worktree(paths, &repo_root, &branch, &worktree, &mut warnings);

    crate::crossing::forget_crossings(&repo_root, name);
    // A loose ref and a workshop outlive the branch config they were written
    // beside, so the retired pipeline's residue is collected here too.
    crate::residue::forget_join_residue(&repo_root, name, &mut warnings);

    // Delete the branch (warn on failure).
    if branch_exists(&repo_root, &branch) {
        match git_output(&repo_root, &["branch", "-D", &branch]) {
            Ok(o) if !o.status.success() => warnings.push(format!(
                "Failed to delete branch: {}",
                String::from_utf8_lossy(&o.stderr).trim()
            )),
            Err(e) => warnings.push(format!("Failed to delete branch: {}", e)),
            _ => {}
        }
    }

    // Record the terminal action in the arc log ([P04]).
    append_arc_log_by(
        paths,
        &repo_root,
        name,
        "discarded",
        &origin.map_or(String::new(), |o| format!("via {o}")),
        by,
    )
    .map_err(|e| ArcError::arc_log(paths, &repo_root, e))?;

    // The handed-back paths are the discard's one irreversible half: they were
    // copied into the base checkout, and an undo names them rather than
    // clawing them back.
    if let Err(e) = crate::oplog::record_complete(
        paths,
        &repo_root,
        op_seq,
        crate::oplog::OpAfter {
            handed_back: work_restored.clone(),
            ..Default::default()
        },
    ) {
        warnings.push(format!("Failed to complete the op-log record: {}", e));
    }

    // The documents stay: a discarded arc's brief and plan are the only trace
    // of decisions the user may want back, and `arc run <name>` reopens on
    // them ([P11]).
    let documents = documents_dir(&repo_root, name);
    Ok(DiscardOutcome {
        name: name.to_string(),
        documents_kept: documents.is_dir().then(|| documents.display().to_string()),
        work_restored,
        warnings,
    })
}

/// What discard must do with the worktree's uncommitted work before the
/// worktree is deleted ([P08]).
struct HandBack {
    /// Paths to copy back to the base checkout.
    restore: Vec<BaseDirtPath>,
    /// Paths the base already holds its own uncommitted edit to. Handing these
    /// back would overwrite the user's other work to complete a discard, so
    /// discard refuses instead.
    conflicts: Vec<String>,
    /// Paths the worktree *deleted*. Deliberately not handed back: the base
    /// still holds the file, so keeping it loses no bytes, while handing the
    /// deletion back would destroy base content in order to finish a teardown.
    deletions: Vec<String>,
}

/// Read what the arc worktree holds uncommitted and sort it into [`HandBack`].
///
/// Scoped to *all* uncommitted worktree work, not only what arrived by
/// `create --carry`: tracking provenance would mean new persisted state, and
/// the broader rule is the more useful one anyway — work typed in a worktree
/// and never committed is destroyed by a discard today.
fn working_set_hand_back(repo_root: &Path, worktree: &Path) -> HandBack {
    let mut out = HandBack {
        restore: Vec::new(),
        conflicts: Vec::new(),
        deletions: Vec::new(),
    };
    if !worktree.exists() {
        return out;
    }
    let base_dirty: std::collections::BTreeSet<String> = base_working_set_dirt(repo_root)
        .into_iter()
        .map(|d| d.path)
        .collect();
    for entry in base_working_set_dirt(worktree) {
        if entry.deleted {
            out.deletions.push(entry.path);
        } else if base_dirty.contains(&entry.path) {
            out.conflicts.push(entry.path);
        } else {
            out.restore.push(entry);
        }
    }
    out
}

/// Copy the worktree's uncommitted work back to the base checkout. Content
/// only: a staged worktree edit arrives on base unstaged, the same asymmetry
/// `create --carry` states in its own flag help.
fn apply_hand_back(
    repo_root: &Path,
    worktree: &Path,
    hand: &HandBack,
    warnings: &mut Vec<String>,
) -> Vec<String> {
    let mut restored = Vec::new();
    for entry in &hand.restore {
        let target = repo_root.join(&entry.path);
        if let Some(dir) = target.parent()
            && let Err(e) = std::fs::create_dir_all(dir)
        {
            warnings.push(format!("Failed to hand back {}: {e}", entry.path));
            continue;
        }
        match std::fs::copy(worktree.join(&entry.path), &target) {
            Ok(_) => restored.push(entry.path.clone()),
            Err(e) => warnings.push(format!("Failed to hand back {}: {e}", entry.path)),
        }
    }
    for path in &hand.deletions {
        warnings.push(format!(
            "The arc deleted {path} without committing it; the base copy is left in place."
        ));
    }
    restored
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ops::test_support::*;
    use crate::ops::*;
    use serial_test::serial;
    use std::fs;
    use tempfile::TempDir;

    // ── The documents home ───────────────────────────────────────────────────

    /// The delete removes the directory and names what was in it, and the
    /// archive keeps the copy git never had.
    #[test]
    fn deleting_documents_removes_the_directory_and_names_its_files() {
        let temp = TempDir::new().unwrap();
        let (_home, paths) = scratch_paths();
        let root = temp.path();
        write_arc_document(root, "ghost", "brief.md");
        write_arc_document(root, "ghost", "tasks.md");
        // A neighbour, so this is a delete of one arc rather than of `.tug/`.
        write_arc_document(root, "keeper", "brief.md");

        let outcome = delete_documents_in(&paths, root, "ghost").unwrap();
        assert_eq!(outcome.name, "ghost");
        assert!(outcome.removed.is_some());
        assert_eq!(outcome.files, vec!["brief.md", "tasks.md"]);
        assert!(!documents_dir(root, "ghost").exists());
        assert!(
            brief_file(root, "keeper").is_file(),
            "the neighbouring arc's brief is untouched"
        );
        let entry = crate::archive::entry(&paths, root, "ghost", None).unwrap();
        assert_eq!(outcome.archived, Some(entry.dir.display().to_string()));
        assert_eq!(entry.files, vec!["brief.md", "tasks.md"]);
    }

    /// A delete of documents that are already gone is a state, not an error:
    /// a second press on a row mid-recompute must not raise a notice.
    #[test]
    fn deleting_absent_documents_succeeds_quietly() {
        let temp = TempDir::new().unwrap();
        let (_home, paths) = scratch_paths();
        let outcome = delete_documents_in(&paths, temp.path(), "never-was").unwrap();
        assert_eq!(outcome.removed, None);
        assert!(outcome.files.is_empty());
        assert_eq!(outcome.archived, None);
        assert!(crate::archive::all_entries(&paths, temp.path()).is_empty());
    }

    /// **An arc that still has a branch is refused by name.** Deleting the
    /// brief out from under a running arc would strand it, and ending an arc
    /// is `discard`'s job — the two verbs stay distinct ([B05]).
    #[test]
    fn deleting_documents_refuses_an_arc_that_still_has_a_branch() {
        let (_temp, root, paths) = repo_for_create();
        create_in(&paths, &root, "live-arc", None, false, None).unwrap();
        write_arc_document(&root, "live-arc", "brief.md");

        let err = delete_documents_in(&paths, &root, "live-arc")
            .expect_err("refused")
            .to_string();
        assert!(err.contains("tugarc/live-arc"), "{err}");
        assert!(err.contains("arc discard"), "{err}");
        assert!(
            brief_file(&root, "live-arc").is_file(),
            "a refusal deletes nothing"
        );
    }

    /// An invalid name never reaches the filesystem — the guard is the same
    /// one every other arc verb takes.
    #[test]
    fn deleting_documents_validates_the_arc_name() {
        let temp = TempDir::new().unwrap();
        let (_home, paths) = scratch_paths();
        assert!(delete_documents_in(&paths, temp.path(), "../escape").is_err());
    }

    /// A discarded arc's kept paperwork, deleted later, is archived as
    /// discarded: the two endings agree that the working directory goes and
    /// the record stays.
    #[test]
    fn deleting_a_discarded_arcs_documents_archives_them_as_discarded() {
        let (_temp, root, paths) = repo_for_create();
        create_in(&paths, &root, "dropped", None, false, None).unwrap();
        write_arc_document(&root, "dropped", "brief.md");
        discard_in(&paths, &root, "dropped", Some("cli")).unwrap();
        assert!(
            documents_dir(&root, "dropped").is_dir(),
            "discard keeps them"
        );

        let outcome = delete_documents_in(&paths, &root, "dropped").unwrap();

        assert!(!documents_dir(&root, "dropped").exists());
        let entry = crate::archive::entry(&paths, &root, "dropped", None).unwrap();
        assert_eq!(entry.fate, crate::archive::ArchiveFate::Discarded);
        assert_eq!(entry.join_sha, None);
        assert_eq!(outcome.archived, Some(entry.dir.display().to_string()));
        assert_eq!(
            fs::read_to_string(entry.dir.join("brief.md")).unwrap(),
            "# Fixture\n"
        );
    }

    /// Paperwork the log never recorded — a door abandoned before it wrote a
    /// line — is abandoned, and dates from its own files.
    #[test]
    fn deleting_unlogged_documents_archives_them_as_abandoned() {
        let temp = TempDir::new().unwrap();
        let (_home, paths) = scratch_paths();
        let root = temp.path();
        write_arc_document(root, "stray", "brief.md");
        let mtime = fs::metadata(brief_file(root, "stray"))
            .unwrap()
            .modified()
            .unwrap();

        delete_documents_in(&paths, root, "stray").unwrap();

        let entry = crate::archive::entry(&paths, root, "stray", None).unwrap();
        assert_eq!(entry.fate, crate::archive::ArchiveFate::Abandoned);
        assert_eq!(
            entry.created,
            chrono::DateTime::<chrono::Utc>::from(mtime)
                .to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
        );
    }

    /// **An archive that fails deletes nothing.** The documents are the only
    /// copy, and a delete is the user's own gesture, so it fails loudly.
    #[test]
    fn deleting_documents_whose_archive_fails_removes_nothing() {
        let temp = TempDir::new().unwrap();
        let (_home, paths) = scratch_paths();
        let root = temp.path();
        write_arc_document(root, "stuck", "brief.md");
        let archive = crate::archive::archive_root(&paths, root);
        fs::create_dir_all(archive.parent().unwrap()).unwrap();
        fs::write(&archive, "not a directory").unwrap();

        assert!(delete_documents_in(&paths, root, "stuck").is_err());
        assert!(brief_file(root, "stuck").is_file(), "the documents stay");
    }

    #[test]
    fn discard_ends_an_arc_that_never_made_a_arc() {
        let (_temp, root, paths) = repo_for_create();
        crate::arc::append_arc_start(&paths, &root, "arc-only", "arc/idea.md").unwrap();
        assert!(crate::arc::read_arc(&paths, &root, "arc-only").is_some());

        let out = discard_in(&paths, &root, "arc-only", Some("cli")).unwrap();
        assert_eq!(out.documents_kept, None);
        assert!(out.work_restored.is_empty());
        assert_eq!(out.warnings.len(), 1, "it says what it ended");
        assert_eq!(crate::arc::read_arc(&paths, &root, "arc-only"), None);
        // With the record ended there is nothing left under the name.
        assert!(discard_in(&paths, &root, "arc-only", Some("cli")).is_err());
    }

    /// The inverse: a discarded arc's decisions are the only trace the user
    /// may want back, so they stay and the receipt says where ([P11]).
    #[test]
    fn a_discarded_arc_keeps_its_documents_and_says_so() {
        let temp = TempDir::new().unwrap();
        let (repo, paths) = bare_repo_beside_state(&temp);
        create_in(&paths, &repo, "kept", None, false, None).unwrap();
        let root = fs::canonicalize(&repo).unwrap();

        let documents = documents_dir(&root, "kept");
        fs::create_dir_all(&documents).unwrap();
        fs::write(documents.join("brief.md"), "# The brief\n").unwrap();
        fs::write(documents.join("plan.md"), TWO_STEP_PLAN).unwrap();

        let out = discard_in(&paths, &root, "kept", Some("cli")).unwrap();
        assert_eq!(
            out.documents_kept.as_deref(),
            Some(&*documents.to_string_lossy())
        );
        assert!(documents.join("brief.md").is_file());
        assert!(documents.join("plan.md").is_file());
        assert!(!branch_present(&root, "tugarc/kept"));
    }

    /// The abandon arm of the carry gesture. Carried work is uncommitted by
    /// design, so the worktree holds the only copy of it — without the
    /// hand-back, `--carry` would move a developer's work somewhere a routine
    /// discard destroys it, which is the tool creating the hazard.
    #[test]
    fn discard_returns_carried_work_to_the_base() {
        let (_temp, root, paths) = repo_for_create();
        fs::write(root.join("scratch.txt"), "notes\n").unwrap();
        create_in(&paths, &root, "returner", None, true, None).unwrap();
        assert!(!root.join("scratch.txt").exists());

        let out = discard_in(&paths, &root, "returner", None).unwrap();
        assert_eq!(out.work_restored, vec!["scratch.txt".to_string()]);
        assert_eq!(
            fs::read_to_string(root.join("scratch.txt")).unwrap(),
            "notes\n"
        );
        assert!(!worktree_path(&root, "returner").exists());
    }

    /// The guard is not carry-specific: work typed in the worktree and never
    /// committed is destroyed by a discard today, and that is the more useful
    /// rule as well as the one that needs no provenance tracking.
    #[test]
    fn discard_returns_work_that_never_arrived_by_carry() {
        let (_temp, root, paths) = repo_for_create();
        create_in(&paths, &root, "typed", None, false, None).unwrap();
        let worktree = worktree_path(&root, "typed");
        fs::write(worktree.join("typed.txt"), "written in the arc\n").unwrap();
        fs::write(worktree.join("README.md"), "# edited in the arc\n").unwrap();

        let out = discard_in(&paths, &root, "typed", None).unwrap();
        assert_eq!(out.work_restored, vec!["README.md", "typed.txt"]);
        assert_eq!(
            fs::read_to_string(root.join("typed.txt")).unwrap(),
            "written in the arc\n"
        );
        assert_eq!(
            fs::read_to_string(root.join("README.md")).unwrap(),
            "# edited in the arc\n"
        );
    }

    /// The one case that cannot be resolved: handing the work back would
    /// overwrite the user's own uncommitted edit. The work stays reachable
    /// rather than being destroyed to complete a discard, and the refusal comes
    /// before anything has moved.
    #[test]
    fn discard_refuses_rather_than_overwrite_a_conflicting_base_edit() {
        let (_temp, root, paths) = repo_for_create();
        create_in(&paths, &root, "clash", None, false, None).unwrap();
        let worktree = worktree_path(&root, "clash");
        fs::write(worktree.join("README.md"), "# the arc's words\n").unwrap();
        fs::write(root.join("README.md"), "# the user's words\n").unwrap();

        let err = discard_in(&paths, &root, "clash", None)
            .unwrap_err()
            .to_string();
        assert!(err.contains("README.md"), "{err}");
        assert_eq!(
            fs::read_to_string(root.join("README.md")).unwrap(),
            "# the user's words\n",
            "the base copy is untouched"
        );
        assert!(worktree.exists(), "the arc is left standing");
        assert!(branch_present(&root, "tugarc/clash"));
    }

    #[test]
    fn discard_of_a_clean_worktree_behaves_exactly_as_before() {
        let (_temp, root, paths) = repo_for_create();
        create_in(&paths, &root, "spotless", None, false, None).unwrap();
        let out = discard_in(&paths, &root, "spotless", None).unwrap();
        assert!(out.work_restored.is_empty());
        assert!(out.warnings.is_empty(), "{:?}", out.warnings);
        assert!(!worktree_path(&root, "spotless").exists());
    }

    /// The pinning test for [P09]: an agent's arc is torn down and the base
    /// checkout does not move by a byte.
    ///
    /// Everything in an abandoned agent's worktree belongs to a process nobody
    /// watched. Restoring it onto the user's checkout is not a courtesy — it is
    /// an edit the user did not make, and it is the incident this mode exists
    /// to close.
    #[test]
    fn an_agent_arc_is_discarded_without_handing_a_byte_back() {
        let (_temp, root, paths) = repo_for_create();
        create_in(&paths, &root, "agent-ci-abc12345", None, false, None).unwrap();
        let worktree = worktree_path(&root, "agent-ci-abc12345");
        fs::write(worktree.join("agent.txt"), "the agent's leftovers\n").unwrap();
        fs::write(worktree.join("README.md"), "# the agent's words\n").unwrap();

        let before = base_fingerprint(&root);
        let out = discard_agent_arc_in(&paths, &root, "agent-ci-abc12345", Some("agent")).unwrap();

        assert!(out.work_restored.is_empty(), "{:?}", out.work_restored);
        assert_eq!(base_fingerprint(&root), before, "the base did not move");
        assert!(!root.join("agent.txt").exists());
        assert!(!worktree.exists());
        assert!(!branch_present(&root, "tugarc/agent-ci-abc12345"));
    }

    /// The case that a mode skipping only `apply_hand_back` would still fail,
    /// and the reason the skip has to reach `working_set_hand_back` itself.
    ///
    /// The read runs before any write and **refuses the whole discard** on a
    /// conflicting base edit. For a user's `--carry` arc that refusal is the
    /// right protection. For an agent's arc it is a leak wearing a message:
    /// the discard fails, the worktree survives, and the wire's next firing
    /// meets an arc that already exists.
    #[test]
    fn an_agent_arc_is_discarded_even_when_the_base_holds_a_conflicting_edit() {
        let (_temp, root, paths) = repo_for_create();
        create_in(&paths, &root, "agent-ci-clash", None, false, None).unwrap();
        let worktree = worktree_path(&root, "agent-ci-clash");
        fs::write(worktree.join("README.md"), "# the agent's words\n").unwrap();
        fs::write(root.join("README.md"), "# the user's words\n").unwrap();

        let before = base_fingerprint(&root);
        discard_agent_arc_in(&paths, &root, "agent-ci-clash", Some("agent")).unwrap();

        assert_eq!(
            fs::read_to_string(root.join("README.md")).unwrap(),
            "# the user's words\n",
            "the user's own uncommitted edit survived untouched"
        );
        assert_eq!(base_fingerprint(&root), before);
        assert!(!worktree.exists(), "and the arc did not survive the clash");
    }

    /// The same bug wearing its other face. `apply_hand_back` **deletes** base
    /// files for every entry in `hand.deletions`, so an agent that removed a
    /// file is one hand-back away from removing it from the user's checkout.
    #[test]
    fn an_agent_arc_that_deleted_a_file_does_not_delete_it_from_the_base() {
        let (_temp, root, paths) = repo_for_create();
        create_in(&paths, &root, "agent-ci-deleter", None, false, None).unwrap();
        let worktree = worktree_path(&root, "agent-ci-deleter");
        assert!(worktree.join("README.md").exists());
        fs::remove_file(worktree.join("README.md")).unwrap();

        let before = base_fingerprint(&root);
        discard_agent_arc_in(&paths, &root, "agent-ci-deleter", Some("agent")).unwrap();

        assert!(
            root.join("README.md").exists(),
            "the base still holds the file the agent deleted in its own tree"
        );
        assert_eq!(base_fingerprint(&root), before);
    }

    /// An agent's arc with committed rounds is torn down the same way. The
    /// caller decided the work was not worth keeping; the mode's promise is
    /// only that nothing reaches the base checkout.
    #[test]
    fn an_agent_arc_with_rounds_is_discarded_and_the_base_does_not_move() {
        let (_temp, root, paths) = repo_for_create();
        create_in(&paths, &root, "agent-ci-rounds", None, false, None).unwrap();
        let worktree = worktree_path(&root, "agent-ci-rounds");
        fs::write(worktree.join("fixed.rs"), "the agent's fix\n").unwrap();
        for args in [
            vec!["add", "-A"],
            vec!["commit", "-m", "tugarc(agent-ci-rounds): the round"],
        ] {
            git_output(&worktree, &args).unwrap();
        }
        assert_eq!(round_count_in(&root, "agent-ci-rounds"), 1);

        let before = base_fingerprint(&root);
        discard_agent_arc_in(&paths, &root, "agent-ci-rounds", Some("agent")).unwrap();

        assert!(!root.join("fixed.rs").exists());
        assert_eq!(base_fingerprint(&root), before);
        assert!(!branch_present(&root, "tugarc/agent-ci-rounds"));
    }

    /// Teardown is symmetric: a discard from inside the universe removes the
    /// branch and the worktree there, leaving the base alone.
    #[serial(tug_repo_universe)]
    #[test]
    fn test_universe_discard_tears_down_inside_the_universe() {
        let temp = TempDir::new().unwrap();
        let (base, universe, _universe, paths) = base_with_universe(&temp);
        create_in(&paths, &universe, "goner", None, false, Some("feature")).unwrap();
        let worktree = universe.join(".tug/worktrees/goner");
        assert!(worktree.exists());

        discard_in(&paths, &universe, "goner", None).unwrap();

        assert!(!worktree.exists(), "worktree gone");
        assert!(!branch_present(&universe, "tugarc/goner"), "branch gone");
        assert!(!base.join(".tug").exists());
    }

    /// A discard records its route the same way — its marker already carries
    /// the word `discarded`, so the note carries the route alone.
    #[test]
    fn a_discard_records_the_route_that_asked_for_it() {
        let temp = TempDir::new().unwrap();
        let repo = temp.path();
        let home = temp.path().join("state");
        init_git_repo(repo);
        let paths = redirect_state_dir(&home);

        create_in(&paths, repo, "dropped", None, false, None).unwrap();
        discard_in(&paths, repo, "dropped", Some("cli")).unwrap();

        let dlog = fs::read_to_string(arc_log_path(&home, repo)).unwrap();
        assert!(
            dlog.contains("discarded  via cli"),
            "arc log should name the route: {dlog}"
        );
    }

    #[test]
    fn undo_of_a_discard_rebuilds_the_arc_and_leaves_handed_back_work_alone() {
        let (_temp, root, paths) = repo_for_create();
        fs::write(root.join("scratch.txt"), "notes\n").unwrap();
        create_in(&paths, &root, "backagain", None, true, None).unwrap();
        let arc_tip = git_stdout(&root, &["rev-parse", "tugarc/backagain"]).unwrap();
        discard_in(&paths, &root, "backagain", None).unwrap();
        assert_eq!(
            fs::read_to_string(root.join("scratch.txt")).unwrap(),
            "notes\n"
        );

        let out = crate::oplog::undo_in(&paths, &root, None).unwrap();

        assert_eq!(out.verb, crate::oplog::OpVerb::Discard);
        assert_eq!(
            git_stdout(&root, &["rev-parse", "tugarc/backagain"]).unwrap(),
            arc_tip
        );
        assert!(worktree_path(&root, "backagain").exists());
        // The hand-back copied the file into the base checkout. Pulling it back
        // out is what this engine never does, so the undo names it instead.
        assert_eq!(
            fs::read_to_string(root.join("scratch.txt")).unwrap(),
            "notes\n",
            "the handed-back file stays where the discard put it"
        );
        assert_eq!(
            out.handed_back_left_in_place,
            vec!["scratch.txt".to_string()]
        );
    }

    #[test]
    fn a_discard_undone_is_redone_without_repeating_the_hand_back() {
        let (_temp, root, paths) = repo_for_create();
        fs::write(root.join("scratch.txt"), "notes\n").unwrap();
        create_in(&paths, &root, "backandgone", None, true, None).unwrap();
        discard_in(&paths, &root, "backandgone", None).unwrap();
        crate::oplog::undo_in(&paths, &root, None).unwrap();
        assert!(branch_exists(&root, "tugarc/backandgone"));

        let out = crate::oplog::redo_in(&paths, &root, None).unwrap();

        assert_eq!(out.verb, crate::oplog::OpVerb::Discard);
        assert!(!branch_exists(&root, "tugarc/backandgone"));
        assert!(!worktree_path(&root, "backandgone").exists());
        // The handed-back file was copied into the base checkout by the
        // original discard and is still there. A redo neither re-copies it nor
        // takes it away; it names it.
        assert_eq!(
            fs::read_to_string(root.join("scratch.txt")).unwrap(),
            "notes\n"
        );
        assert_eq!(
            out.handed_back_left_in_place,
            vec!["scratch.txt".to_string()]
        );
    }

    #[test]
    fn a_discard_records_what_it_handed_back() {
        let (_temp, root, paths) = repo_for_create();
        fs::write(root.join("scratch.txt"), "notes\n").unwrap();
        create_in(&paths, &root, "recorder", None, true, None).unwrap();
        let arc_tip = git_stdout(&root, &["rev-parse", "tugarc/recorder"]).unwrap();

        discard_in(&paths, &root, "recorder", None).unwrap();

        let op = crate::oplog::list_ops(&paths, &root)
            .into_iter()
            .find(|o| o.verb == crate::oplog::OpVerb::Discard)
            .expect("the discard recorded an operation");
        assert_eq!(op.before.arc_tip, arc_tip);
        let after = op.after.expect("a completed discard has an after");
        assert_eq!(
            after.handed_back,
            vec!["scratch.txt".to_string()],
            "the handed-back paths are named, because an undo cannot claw them back"
        );
        assert!(
            git_output(&root, &["cat-file", "-e", &format!("{arc_tip}^{{commit}}")])
                .unwrap()
                .status
                .success(),
            "the discarded arc's tip survives its branch"
        );
    }

    #[test]
    fn test_arc_discard_full_lifecycle() {
        let temp = TempDir::new().unwrap();
        let repo = temp.path();
        let home = temp.path().join("state");
        init_git_repo(repo);
        let paths = redirect_state_dir(&home);

        create_in(
            &paths,
            repo,
            "test-arc",
            Some("Test".to_string()),
            false,
            None,
        )
        .unwrap();
        let worktree = repo.join(".tug/worktrees/test-arc");
        fs::write(worktree.join("test.txt"), "test\n").unwrap();

        let result = discard_in(&paths, repo, "test-arc", None);
        assert!(result.is_ok());

        assert!(!worktree.exists());
        assert!(!branch_present(repo, "tugarc/test-arc"));

        let dlog = fs::read_to_string(arc_log_path(&home, repo)).unwrap();
        assert!(
            dlog.contains("discarded"),
            "arc log should record discard: {dlog}"
        );
    }

    #[test]
    fn test_arc_discard_nonexistent_fails() {
        let temp = TempDir::new().unwrap();
        let repo = temp.path();
        init_git_repo(repo);
        let paths = redirect_state_dir(&temp.path().join("state"));

        let result = discard_in(&paths, repo, "nonexistent", None);
        assert!(result.is_err());
        assert!(result.unwrap_err().to_string().contains("not found"));
    }
}
