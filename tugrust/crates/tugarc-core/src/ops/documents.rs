//! The arc's documents home: `.tug/arcs/<name>/`, the brief, plan and task
//! list in it, the record of the idea and the sketch the work began as, the
//! ledger read off them, and the `.tug/` exclusion.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tugcore::instance::Paths;

use super::git::git_stdout;
use super::main_repo_root;
use crate::error::ArcError;
use crate::log::validate_arc_name;

// --- the arc's documents home ----------------------------------------------

/// The directory holding an arc's documents: `<repo>/.tug/arcs/<name>`.
///
/// The directory component is the validated raw name, not
/// [`sanitize_branch_name`]'s spelling: nothing constrains a directory name
/// beyond `validate_arc_name`, so the raw name round-trips and enumeration
/// maps a directory back to its arc with no inverse function.
///
/// `repo` is normalized through [`main_repo_root`] here rather than trusted,
/// because both callers outside this crate hold paths that may be linked
/// worktrees (a card's project directory, the CLI's cwd) and `main_repo_root`
/// is crate-private. Without it an arc's worktree would resolve its own empty
/// `.tug/arcs/` and a run would write a second ledger nothing reads.
pub fn documents_dir(repo: &Path, name: &str) -> PathBuf {
    main_repo_root(repo).join(".tug").join("arcs").join(name)
}

/// The arc's brief: `<repo>/.tug/arcs/<name>/brief.md`.
pub fn brief_file(repo: &Path, name: &str) -> PathBuf {
    documents_dir(repo, name).join("brief.md")
}

/// The arc's plan: `<repo>/.tug/arcs/<name>/plan.md`.
pub fn plan_file(repo: &Path, name: &str) -> PathBuf {
    documents_dir(repo, name).join("plan.md")
}

/// The arc's record of its sketch: `<repo>/.tug/arcs/<name>/sketch.md`.
///
/// The one record of where the work came from: an opening paragraph saying
/// what is wanted, then the approach and the parts of the work, with a
/// reference to the session and turns. The turns themselves are not copied:
/// the brief carries the decisions. A record and not a document the arc runs
/// on: it neither opens an arc nor decides its kind, and an arc without one is
/// an arc whose source could not be found.
pub fn sketch_file(repo: &Path, name: &str) -> PathBuf {
    documents_dir(repo, name).join("sketch.md")
}

/// The arc's task list: `<repo>/.tug/arcs/<name>/tasks.md`.
///
/// What a `/arc` door writes beside the brief: an `{#execution-steps}`
/// section over a `{#step-status-ledger}` and nothing else. It is a ledger,
/// not a plan — `plan lint` holds it to no skeleton — and its presence is what
/// tells the wheel to open at implement rather than devise.
pub fn tasks_file(repo: &Path, name: &str) -> PathBuf {
    documents_dir(repo, name).join("tasks.md")
}

/// What [`open_arc`] did: which of the two acts it performed, and the record
/// that stands afterwards.
///
/// Both flags false is the third answer and the common one — an arc that was
/// already open and carried no stop is left exactly as it was.
#[derive(Debug, Clone)]
pub struct OpenOutcome {
    /// The arc had no record and one was written.
    pub started: bool,
    /// The arc carried a stop and an `arc-resume` cleared it.
    pub resumed: bool,
    /// The arc was done and its audit had gone stale, so the `arc-resume`
    /// reopened it at the audit stage ([`reopen_stale_audit`]). Implies
    /// `resumed`.
    pub reaudit: bool,
    /// The record as it reads after whichever act ran.
    pub record: crate::arc::ArcRecord,
}

/// Open an arc on its own documents, or resume one that stopped.
///
/// The document is the arc's brief, or its plan when only that exists — the
/// arc has no address to be given, because an arc's documents live at one
/// place. An arc that already exists is resumed whatever its document, since
/// the record is the arc's identity and a second `arc-start` would make one arc
/// read as two.
///
/// The kind is derived from the documents by [`kind_from_documents`] and
/// recorded on the opening ([B04] of the one-door brief). A resume derives
/// nothing, for the same reason a second `arc-start` is refused: the arc's
/// kind is part of what the record *is*, and a resume that re-read the
/// documents would let one arc run two progressions when a later stage wrote
/// a plan beside a task list.
///
/// Separated from the verb so the decision is testable over a synthesized log
/// with no session and no instance — and it lives here, in the engine, rather
/// than in the `tugtool` binary crate, because the server opens arcs too
/// ([P05]) and cannot depend on a binary.
///
/// **Every arc has a brief of its own.** A new arc whose `brief.md` is a
/// brief another arc already carries — open, joined, or queued under another
/// name — is refused before anything is written, and the refusal says to
/// write a brief for the piece. A resume is never refused: an arc with a
/// record is its brief's holder, not a second arc on it.
pub fn open_arc(paths: &Paths, root: &Path, arc: &str) -> Result<OpenOutcome, ArcError> {
    open_arc_by(paths, root, arc, &crate::work_log::By::none(), None)
}

/// [`open_arc`], naming `by` as the session that opened it on the work-log
/// line the opening leaves, and `engine` as the stored name of the engine its
/// card runs on.
///
/// A new arc records that engine beside its kind. An arc that has one already
/// is refused on a card running another, before anything is written: it runs
/// on one engine from its opening to its audit. `None` is a caller that
/// cannot tell, which records nothing and refuses nothing.
pub fn open_arc_by(
    paths: &Paths,
    root: &Path,
    arc: &str,
    by: &crate::work_log::By,
    engine: Option<&str>,
) -> Result<OpenOutcome, ArcError> {
    validate_arc_name(arc).map_err(ArcError::InvalidName)?;
    if let Some(record) = crate::arc::read_arc(paths, root, arc) {
        if let Some(refusal) = engine.and_then(|engine| record.engine_refusal(engine)) {
            return Err(ArcError::Refused(refusal));
        }
        return resume_arc(paths, root, arc, record);
    }

    // One sentence for the one refusal, said by whichever of the two reads
    // gets there first.
    let missing = || {
        ArcError::Refused(format!(
            "arc '{arc}' has no brief, plan, or task list at {} — write one first",
            documents_dir(root, arc).display()
        ))
    };
    let file = if brief_file(root, arc).is_file() {
        "brief.md"
    } else if plan_file(root, arc).is_file() {
        "plan.md"
    } else if tasks_file(root, arc).is_file() {
        // A task list with no brief beside it: unusual, since the `/arc`
        // door writes both, but it is a document the wheel can open on and
        // refusing it would be a rule with no reason behind it.
        "tasks.md"
    } else {
        return Err(missing());
    };
    // Unreachable once the ladder found a document — both reads look at the
    // same three addresses — but the kind belongs to the record and is not
    // worth inventing a default for.
    let Some(kind) = kind_from_documents(root, arc) else {
        return Err(missing());
    };
    // Repo-relative in the record, which is what the stage divider shows and
    // what the runner resolves against the main root.
    let relative = format!(".tug/arcs/{arc}/{file}");
    refuse_a_held_brief(paths, root, arc)?;

    crate::arc::append_arc_start_by(paths, root, arc, &relative, by)
        .map_err(|e| ArcError::arc_log(paths, root, e))?;
    // Written after `arc-start`, so a reader that stops at the first marker
    // still finds the document. Every line is this opening's.
    crate::arc::append_arc_kind(paths, root, arc, kind)
        .map_err(|e| ArcError::arc_log(paths, root, e))?;
    if let Some(engine) = engine {
        crate::arc::append_arc_engine(paths, root, arc, engine)
            .map_err(|e| ArcError::arc_log(paths, root, e))?;
    }
    let record = crate::arc::read_arc(paths, root, arc).ok_or_else(|| {
        ArcError::arc_log_said(
            paths,
            root,
            format!("wrote the arc for '{arc}' but could not read it back"),
        )
    })?;
    Ok(OpenOutcome {
        started: true,
        resumed: false,
        reaudit: false,
        record,
    })
}

/// Refuse opening `arc` when its `brief.md` is a brief another arc carries.
///
/// The copy is identified by its id line when it names a recorded brief: the
/// door copies a handed-in brief verbatim, so a brief the brief skill wrote
/// carries its id into the copy. Otherwise by bytes, against the file of each
/// entry that would hold against `arc`: a brief queued by a list or by
/// `cycle queue` was recorded without an id line. A brief the door wrote
/// itself matches neither and is never held.
///
/// The entry may be on any project's cycle, since a cycle can hold work in
/// another project. One queued for `arc` itself is the arc's own there as it
/// is here. By bytes, another project's entry counts only when its brief is
/// one of this project's: a file there that reads the same is that project's.
fn refuse_a_held_brief(paths: &Paths, root: &Path, arc: &str) -> Result<(), ArcError> {
    let Ok(copy) = std::fs::read(brief_file(root, arc)) else {
        return Ok(());
    };
    let text = String::from_utf8_lossy(&copy);
    let log = crate::cycle::arc_log_text(paths, root);
    let records = crate::cycle::cycles(paths, root);
    let none: crate::cycle::Released = &|_, _, _| false;
    let known = crate::brief::id_line(&text)
        .and_then(|id| crate::brief::find_brief(paths, id).into_iter().next())
        .map(|(_, brief)| brief);
    if let Some(brief) = &known
        && let Some(why) = crate::spike_brief::refusal(paths, root, brief)
    {
        return Err(ArcError::Refused(format!("arc '{arc}' cannot open: {why}")));
    }
    let holder = match known {
        Some(brief) => {
            crate::cycle::brief_holder(&log, &records, Some(&brief.id), &brief.path, arc, none)
                .or_else(|| crate::cycle::held_elsewhere(paths, root, &brief.id, arc))
        }
        None => {
            let main = main_repo_root(root);
            let reads_the_same =
                |file: std::path::PathBuf| std::fs::read(file).is_ok_and(|bytes| bytes == copy);
            crate::cycle::holder_where(&log, &records, arc, none, &|entry| {
                !entry.brief.is_empty() && reads_the_same(entry.brief_file(&main))
            })
            .or_else(|| {
                crate::brief::briefs(paths, root)
                    .into_iter()
                    .filter(|b| reads_the_same(main.join(&b.path)))
                    .find_map(|b| crate::cycle::held_elsewhere(paths, root, &b.id, arc))
            })
        }
    };
    let Some(h) = holder else {
        return Ok(());
    };
    let queued = if h.opened {
        String::new()
    } else {
        format!(", or open the queued arc as /arc {}", h.arc)
    };
    Err(ArcError::Refused(format!(
        "arc '{arc}' cannot open: its brief already carries arc '{}' (entry {} of cycle {}); write a brief of its own for this piece with /tugplug:brief{queued}",
        h.arc, h.n, h.cycle
    )))
}

/// Pick a stopped arc back up: write `arc-resume` naming the stage it stopped
/// in, which clears the stop and tells the runner which stage to rotate again
/// on the calling session's next idle ([P11]). An arc that is not stopped is
/// left as it is — its record is already what the runner reads.
///
/// **A done arc is resumable at its audit, and only there.** When its audit
/// has gone stale — the head or the base it was made against has moved — the
/// arc reopens at the audit stage through [`reopen_stale_audit`]. A done arc
/// whose audit still stands has nothing to re-audit, and is refused.
fn resume_arc(
    paths: &Paths,
    root: &Path,
    name: &str,
    record: crate::arc::ArcRecord,
) -> Result<OpenOutcome, ArcError> {
    if record.done {
        if !reopen_stale_audit(paths, root, name)? {
            return Err(ArcError::Refused(format!(
                "arc '{name}' is done and its audit still stands — there is nothing to re-audit"
            )));
        }
        let record = read_back(paths, root, name)?;
        return Ok(OpenOutcome {
            started: false,
            resumed: true,
            reaudit: true,
            record,
        });
    }
    let Some((stage, _)) = record.stopped else {
        return Ok(OpenOutcome {
            started: false,
            resumed: false,
            reaudit: false,
            record,
        });
    };
    crate::arc::append_arc_resume(paths, root, name, stage)
        .map_err(|e| ArcError::arc_log(paths, root, e))?;
    let record = read_back(paths, root, name)?;
    Ok(OpenOutcome {
        started: false,
        resumed: true,
        reaudit: false,
        record,
    })
}

/// The record after a resume wrote to it.
fn read_back(paths: &Paths, root: &Path, name: &str) -> Result<crate::arc::ArcRecord, ArcError> {
    crate::arc::read_arc(paths, root, name).ok_or_else(|| {
        ArcError::arc_log_said(
            paths,
            root,
            format!("resumed the arc for '{name}' but could not read it back"),
        )
    })
}

/// Reopen a finished arc at its audit stage when the audit no longer
/// describes it — the one door every re-audit takes.
///
/// Writes `arc-resume audit` when the arc stands audited and the head or base
/// that audit was made against has moved, and returns whether it did. The
/// arc is finished, or stopped at its audit by the window between a mark and
/// the runner's tick ([`crate::arc::reaudit_admits`]): an audit that went
/// stale there is as much the door's as one that went stale after `done`.
/// That one line is the whole act: it clears `done` and the stop in the
/// record, and the runner seats
/// the audit on the bound card's next idle, through the same resume arm a
/// stopped arc takes. `tugtool arc run`, the fold's Re-audit, and the
/// base-motion engine's bind wake all come here, so the three cannot disagree
/// about when an arc may go back.
///
/// Idempotent by construction: a reopened arc is no longer done, and a second
/// call on one is a no-op.
///
/// **A join in flight answers `false` before anything is read.** The join is
/// taking the arc's branch and worktree down, so the tips are moving under
/// it, and a resume line written now would land after `joined` and start a
/// fresh record of an arc that has ended.
pub fn reopen_stale_audit(paths: &Paths, root: &Path, name: &str) -> Result<bool, ArcError> {
    if super::join_in_flight(paths, root, name) {
        return Ok(false);
    }
    let Some(record) = crate::arc::read_arc(paths, root, name) else {
        return Ok(false);
    };
    let stopped = record
        .stopped
        .as_ref()
        .map(|(stage, word)| (*stage, word.as_str()));
    if !crate::arc::reaudit_admits(record.done, stopped) {
        return Ok(false);
    }
    let declarations = crate::log::read_declarations(paths, root, name);
    if !crate::log::audit_stale(&declarations, &super::live_tips(root, name)) {
        return Ok(false);
    }
    crate::arc::append_arc_resume(paths, root, name, crate::arc::ArcStage::Audit)
        .map_err(|e| ArcError::arc_log(paths, root, e))?;
    Ok(true)
}

/// Re-stamp a finished arc's audit onto the tips it stands on now — the quiet
/// answer to an audit that went stale on the base alone.
///
/// The caller has already done the work the mark vouches for: it found the
/// audited head still standing, replayed the arc onto the moved base without
/// a conflict, and verified the fit green. What is left is the record, and
/// this writes it: a fresh `audited` mark carrying the live pair, so the arc
/// reads ready again with no turn spent on it. Returns whether it wrote;
/// an arc that is not done, or whose audit already stands, is left alone, and
/// so is one whose join is in flight, for the reason [`reopen_stale_audit`]
/// gives.
pub fn restamp_audit(paths: &Paths, root: &Path, name: &str) -> Result<bool, ArcError> {
    if super::join_in_flight(paths, root, name) {
        return Ok(false);
    }
    let Some(record) = crate::arc::read_arc(paths, root, name) else {
        return Ok(false);
    };
    if !record.done {
        return Ok(false);
    }
    let declarations = crate::log::read_declarations(paths, root, name);
    if !crate::log::audit_stale(&declarations, &super::live_tips(root, name)) {
        return Ok(false);
    }
    super::mark_in(
        paths,
        root,
        name,
        crate::log::MarkStage::Audited,
        Some("by: engine · re-stamped: the base moved, the replay was clean, the fit verified"),
    )?;
    Ok(true)
}

/// The document whose Step Status Ledger this arc's steps are walked from.
///
/// **`plan.md` outranks `tasks.md`.** An arc with both is a planned arc
/// whose task list is vestigial, and the plan is what the devise and review
/// stages settled. An arc with only a task list walks that. An arc with
/// neither has no ledger and returns `None`, which every caller reports as the
/// refusal it is rather than inventing a path.
///
/// This is the whole of the discrimination between plain and planned: the
/// documents on disk, at their own addresses, read the same way by the runner,
/// the step verb, and the feed.
pub fn ledger_file(repo: &Path, name: &str) -> Option<PathBuf> {
    let plan = plan_file(repo, name);
    if plan.is_file() {
        return Some(plan);
    }
    let tasks = tasks_file(repo, name);
    tasks.is_file().then_some(tasks)
}

/// The kind an arc opens as, read off its documents ([B04]).
///
/// `None` when no document exists. `Plain` when a task list exists and no
/// plan does — the shape the door leaves after settling the steps itself.
/// `Planned` otherwise: a brief alone, a plan alone, a brief with a plan,
/// or a plan beside a vestigial task list, because `plan.md` outranks
/// `tasks.md` exactly as it does for [`ledger_file`].
pub fn kind_from_documents(repo: &Path, name: &str) -> Option<crate::arc::ArcKind> {
    let brief = brief_file(repo, name).is_file();
    let plan = plan_file(repo, name).is_file();
    let tasks = tasks_file(repo, name).is_file();
    if !brief && !plan && !tasks {
        return None;
    }
    if tasks && !plan {
        return Some(crate::arc::ArcKind::Plain);
    }
    Some(crate::arc::ArcKind::Planned)
}

/// Every name under `<repo>/.tug/arcs/` that is an arc with documents.
///
/// Sorted, and filtered twice: the directory name must pass
/// `validate_arc_name`, and the directory must actually hold a brief or a
/// plan or a task list. An absent `.tug/arcs` is an empty list, not an error —
/// a repository with no arcs is the ordinary case.
pub fn document_arcs(repo: &Path) -> Vec<String> {
    document_arc_dirs(repo)
        .into_iter()
        .filter(|name| !ArcDocuments::read(repo, name).is_empty())
        .collect()
}

/// Every arc-named directory under `.tug/arcs/`, whether or not it holds a
/// document yet — the superset [`document_arcs`] filters.
///
/// An empty directory is what a door's first act leaves behind: `arc
/// documents --ensure --bind` makes it and binds the session in the same
/// breath, seconds before the brief is written. A surface that reads the
/// binding needs the directory listed in that gap, and only a caller that
/// knows the bindings can say which empty directories are an arc opening and
/// which are litter — so this scan does not decide, and `document_arcs` keeps
/// deciding the way it always has.
pub fn document_arc_dirs(repo: &Path) -> Vec<String> {
    let root = main_repo_root(repo).join(".tug").join("arcs");
    let Ok(entries) = std::fs::read_dir(&root) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| validate_arc_name(name).is_ok())
        .collect();
    names.sort();
    names
}

/// Which of an arc's documents exist, with the first heading of each, and
/// the text of its idea and sketch records.
///
/// Absolute paths, present only when the file is there. The title is a
/// convenience for a surface that cannot open the file itself (the deck has no
/// filesystem); a file whose bytes cannot be read leaves the title `None`
/// rather than failing the read. The records ride as text for the same
/// reason, with their heading and their `Source:` line taken off, so what is
/// left is what the Idea and Sketch panels show. A record is not a document,
/// so it never makes an arc non-empty.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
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
    /// The sketch record's text (`sketch.md`), when it holds any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sketch_text: Option<String>,
}

impl ArcDocuments {
    /// Stat every document of `name` under `repo`.
    pub fn read(repo: &Path, name: &str) -> Self {
        let dir = documents_dir(repo, name);
        let (brief, brief_title) = read_document(&dir.join("brief.md"));
        let (plan, plan_title) = read_document(&dir.join("plan.md"));
        let (tasks, tasks_title) = read_document(&dir.join("tasks.md"));
        Self {
            brief,
            brief_title,
            plan,
            plan_title,
            tasks,
            tasks_title,
            sketch_text: read_record(&dir.join("sketch.md")),
        }
    }

    /// True when the arc has no document at all.
    pub fn is_empty(&self) -> bool {
        self.brief.is_none() && self.plan.is_none() && self.tasks.is_none()
    }
}

/// A document's absolute path and its first heading's text, when it exists.
fn read_document(path: &Path) -> (Option<String>, Option<String>) {
    if !path.is_file() {
        return (None, None);
    }
    let abs = path.to_string_lossy().to_string();
    let title = std::fs::read_to_string(path)
        .ok()
        .and_then(|text| first_heading(&text));
    (Some(abs), title)
}

/// The readable text of a document's first markdown heading, if it has one.
pub fn first_heading(text: &str) -> Option<String> {
    text.lines()
        .find(|line| line.starts_with('#'))
        .map(heading_text)
}

/// A record's text, when the file is there and holds any: the leading
/// heading (`# Idea`, `# Sketch`) and the trailing `Source:` line, which say
/// what the record is and where it came from, are taken off, and the rest is
/// trimmed. A record past [`RECORD_TEXT_LIMIT`] characters is cut there with
/// an ellipsis, since it rides every snapshot of the arc feed.
fn read_record(path: &Path) -> Option<String> {
    let text = std::fs::read_to_string(path).ok()?;
    record_text(&text)
}

/// A record's text as a feed carries it: its [`record_body`], cut at
/// [`RECORD_TEXT_LIMIT`] characters with an ellipsis.
pub fn record_text(text: &str) -> Option<String> {
    let body = record_body(text)?;
    if body.chars().count() > RECORD_TEXT_LIMIT {
        let cut: String = body.chars().take(RECORD_TEXT_LIMIT).collect();
        return Some(format!("{}…", cut.trim_end()));
    }
    Some(body)
}

/// A record's body: the text with its leading heading (`# Idea`, `# Sketch`)
/// and its trailing `Source:` line taken off, trimmed. `None` when nothing is
/// left.
pub fn record_body(text: &str) -> Option<String> {
    let mut lines: Vec<&str> = text.lines().collect();
    while lines.first().is_some_and(|l| l.trim().is_empty()) {
        lines.remove(0);
    }
    if lines.first().is_some_and(|l| l.starts_with('#')) {
        lines.remove(0);
    }
    while lines.last().is_some_and(|l| l.trim().is_empty()) {
        lines.pop();
    }
    if lines
        .last()
        .is_some_and(|l| l.trim_start().starts_with("Source:"))
    {
        lines.pop();
    }
    let body = lines.join("\n").trim().to_string();
    (!body.is_empty()).then_some(body)
}

/// The most of a record's text the feed carries: room for a long prompt,
/// short of a pasted file.
pub const RECORD_TEXT_LIMIT: usize = 8000;

/// The readable text of a markdown heading line: leading `#`s, a trailing
/// `{#anchor}`, and surrounding `**` removed.
fn heading_text(line: &str) -> String {
    let mut text = line.trim_start_matches('#').trim();
    if let Some(open) = text.rfind("{#")
        && text.ends_with('}')
    {
        text = text[..open].trim();
    }
    text.trim_matches('*').trim().to_string()
}

/// A `plan` verb's argument: the arc's name, or a path to a document.
///
/// The shape decides, and the rule is pure so the CLI and the deck agree: an
/// argument carrying a separator, starting with `.`, or ending in `.md` is a
/// path; anything else is a name. An arc named `foo.md` cannot exist —
/// `validate_arc_name` refuses `.` — so the two forms cannot collide.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DocumentArgument {
    Name(String),
    Path(PathBuf),
}

impl DocumentArgument {
    pub fn parse(arg: &str) -> Self {
        if arg.contains('/') || arg.contains('\\') || arg.starts_with('.') || arg.ends_with(".md") {
            DocumentArgument::Path(PathBuf::from(arg))
        } else {
            DocumentArgument::Name(arg.to_string())
        }
    }
}

/// Opens the block `tugarc-core` owns inside `.git/info/exclude`.
const TUG_EXCLUDE_BLOCK_START: &str = "# tug:arcs";
/// Closes it. Everything between the two markers is ours; everything outside
/// is the user's and is never reordered, rewritten, or removed. Its own marker
/// pair rather than the attachments module's: two owners editing one block is
/// the drift the pair exists to prevent.
const TUG_EXCLUDE_BLOCK_END: &str = "# end tug:arcs";

/// The exclude-file contents that carry `line`, or `None` when they already do.
///
/// Pure over its inputs: the block arithmetic is the part that can be wrong,
/// and it is tested without touching a repo.
fn exclude_contents_with(existing: &str, line: &str) -> Option<String> {
    let start = existing
        .lines()
        .position(|l| l.trim() == TUG_EXCLUDE_BLOCK_START);
    let end = start.and_then(|from| {
        existing
            .lines()
            .skip(from + 1)
            .position(|l| l.trim() == TUG_EXCLUDE_BLOCK_END)
            .map(|offset| from + 1 + offset)
    });

    let Some((start, end)) = start.zip(end) else {
        let mut out = existing.to_string();
        if !out.is_empty() && !out.ends_with('\n') {
            out.push('\n');
        }
        if !out.is_empty() {
            out.push('\n');
        }
        out.push_str(TUG_EXCLUDE_BLOCK_START);
        out.push('\n');
        out.push_str(line);
        out.push('\n');
        out.push_str(TUG_EXCLUDE_BLOCK_END);
        out.push('\n');
        return Some(out);
    };

    if existing
        .lines()
        .skip(start + 1)
        .take(end - start - 1)
        .any(|l| l.trim() == line)
    {
        return None;
    }

    let mut out = String::new();
    for (i, existing_line) in existing.lines().enumerate() {
        if i == end {
            out.push_str(line);
            out.push('\n');
        }
        out.push_str(existing_line);
        out.push('\n');
    }
    Some(out)
}

/// Whether the project's own ignore rules already cover `.tug/`.
///
/// Spawned through [`tugcore::git_command_for_check_ignore`] rather than the
/// ordinary door, because `check-ignore` is the one subcommand that refuses
/// the literal-pathspec setting every other git run carries [B03]. The
/// argument is a pattern Tug wrote, never a path it read, so there is nothing
/// the setting would have protected here.
///
/// The trailing slash matters: a `.tug/` pattern only matches a directory, and
/// `check-ignore` on a bare `.tug` that does not exist yet reads as a file and
/// answers "not ignored".
pub(crate) fn tug_dir_is_ignored(repo: &Path) -> bool {
    tugcore::git_command_for_check_ignore()
        .arg("-C")
        .arg(repo)
        .args(["check-ignore", "-q", ".tug/"])
        .output()
        .is_ok_and(|out| out.status.success())
}

/// Keep `<repo>/.tug/` out of git, for a project whose `.gitignore` does not.
///
/// Every arc artifact in the tree lives under `.tug/` — the worktrees, and now
/// the documents — and a project that never declared it would show the whole
/// directory as untracked, dirtying the base checkout in the act of starting an
/// arc. Three choices carry the same weight they carry in tugcast's
/// attachments exclusion:
///
/// - **`.git/info/exclude`, not the project's `.gitignore`.** The exclude file
///   needs no commit and produces no working-tree diff, in a file the user owns.
/// - **An anchored exact path (`/.tug/`), never a bare pattern.**
/// - **The file is found through `--git-common-dir`, never `<root>/.git`.** In a
///   linked worktree — which is what every arc is — `.git` is a file.
///
/// Idempotent and quiet: a project that already ignores `.tug` is left alone,
/// and every failure is logged nowhere and propagated nowhere. A document that
/// landed on disk must not be reported as failed because a housekeeping write
/// did.
pub fn ensure_tug_excluded(repo: &Path) {
    let repo = main_repo_root(repo);
    if tug_dir_is_ignored(&repo) {
        return;
    }
    let Ok(common_dir) = git_stdout(
        &repo,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    ) else {
        return;
    };
    if common_dir.is_empty() {
        return;
    }
    let info = PathBuf::from(common_dir).join("info");
    let exclude = info.join("exclude");
    let existing = std::fs::read_to_string(&exclude).unwrap_or_default();
    let Some(updated) = exclude_contents_with(&existing, "/.tug/") else {
        return;
    };
    if std::fs::create_dir_all(&info).is_err() {
        return;
    }
    let _ = std::fs::write(&exclude, updated);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ops::test_support::*;
    use crate::ops::*;
    use std::fs;
    use std::path::Path;
    use tempfile::TempDir;

    #[test]
    fn documents_home_is_spelled_from_the_raw_name() {
        let temp = TempDir::new().unwrap();
        let root = temp.path();
        assert!(
            documents_dir(root, "foo-bar").ends_with(".tug/arcs/foo-bar"),
            "{}",
            documents_dir(root, "foo-bar").display()
        );
        assert!(brief_file(root, "foo-bar").ends_with(".tug/arcs/foo-bar/brief.md"));
        assert!(plan_file(root, "foo-bar").ends_with(".tug/arcs/foo-bar/plan.md"));
        assert!(tasks_file(root, "foo-bar").ends_with(".tug/arcs/foo-bar/tasks.md"));
    }

    /// The whole of the discrimination between plain and planned: which
    /// document is on disk. A plan outranks a task list, so an arc that grew a
    /// plan walks the plan and the vestigial task list is never consulted.
    #[test]
    fn the_ledger_is_the_plan_when_there_is_one_and_the_task_list_otherwise() {
        let temp = TempDir::new().unwrap();
        let root = temp.path();
        let dir = documents_dir(root, "ledgered");
        fs::create_dir_all(&dir).unwrap();

        // Neither document: no ledger, and no invented path.
        assert_eq!(ledger_file(root, "ledgered"), None);

        // A task list alone is an arc's ledger.
        fs::write(dir.join("tasks.md"), "# tasks\n").unwrap();
        assert_eq!(ledger_file(root, "ledgered"), Some(dir.join("tasks.md")));

        // A plan beside it outranks it.
        fs::write(dir.join("plan.md"), "# plan\n").unwrap();
        assert_eq!(ledger_file(root, "ledgered"), Some(dir.join("plan.md")));

        // A plan alone is a planned arc's ledger, as it always was.
        fs::remove_file(dir.join("tasks.md")).unwrap();
        assert_eq!(ledger_file(root, "ledgered"), Some(dir.join("plan.md")));
    }

    /// Table T01 of the one-door plan, every row of it, read straight off the
    /// documents. The `None` row is the one that matters twice over: a
    /// directory with nothing in it and a directory that was never made both
    /// answer "no kind", because the kind is a fact about documents and there
    /// are none.
    #[test]
    fn the_kind_is_read_off_the_documents() {
        use crate::arc::ArcKind::{Plain, Planned};

        let temp = TempDir::new().unwrap();
        let root = temp.path();

        // Never made: no kind, and nothing created by asking.
        assert_eq!(kind_from_documents(root, "absent"), None);
        assert!(!documents_dir(root, "absent").exists());

        for (row, (documents, expected)) in [
            (&[][..], None),
            (&["brief.md"][..], Some(Planned)),
            (&["plan.md"][..], Some(Planned)),
            (&["tasks.md"][..], Some(Plain)),
            (&["brief.md", "tasks.md"][..], Some(Plain)),
            (&["brief.md", "plan.md"][..], Some(Planned)),
            (&["plan.md", "tasks.md"][..], Some(Planned)),
            (&["brief.md", "plan.md", "tasks.md"][..], Some(Planned)),
        ]
        .into_iter()
        .enumerate()
        {
            // One arc per row, so no row inherits the last one's documents.
            let name = format!("kinded-{row}");
            let dir = documents_dir(root, &name);
            fs::create_dir_all(&dir).unwrap();
            for document in documents {
                fs::write(dir.join(document), "# fixture\n").unwrap();
            }
            assert_eq!(
                kind_from_documents(root, &name),
                expected,
                "documents {documents:?}"
            );
        }
    }

    #[test]
    fn documents_dir_answers_the_main_root_from_a_linked_worktree() {
        let temp = TempDir::new().unwrap();
        let (repo, paths) = repo_beside_state(&temp);
        let outcome = create_in(&paths, &repo, "wt-arc", None, false, None).unwrap();
        let worktree = Path::new(&outcome.worktree);

        let from_worktree = documents_dir(worktree, "wt-arc");
        let from_main = documents_dir(&fs::canonicalize(&repo).unwrap(), "wt-arc");

        assert_eq!(from_worktree, from_main);
        assert!(
            !from_worktree.starts_with(worktree),
            "a linked worktree must not resolve its own .tug/arcs: {}",
            from_worktree.display()
        );
    }

    #[test]
    fn arc_documents_read_carries_the_records_text_without_heading_or_source() {
        let temp = TempDir::new().unwrap();
        let root = temp.path();
        let dir = documents_dir(root, "records");
        fs::create_dir_all(&dir).unwrap();

        let none = ArcDocuments::read(root, "records");
        assert_eq!(none.sketch_text, None);

        fs::write(
            dir.join("sketch.md"),
            "# Sketch\n\nMake New Arc a button.\n\nA button and a menu item.\n\n- The button\n\nSource: session 0f3c1e5a-9b27-4c1d-8e36-5a7f2d4b6c90, turns 3–4\n",
        )
        .unwrap();

        let docs = ArcDocuments::read(root, "records");
        assert_eq!(
            docs.sketch_text.as_deref(),
            Some("Make New Arc a button.\n\nA button and a menu item.\n\n- The button")
        );
        // Records are not documents.
        assert!(docs.is_empty());

        fs::write(
            dir.join("sketch.md"),
            "# Sketch\n\nSource: session x, turn 4\n",
        )
        .unwrap();
        let docs = ArcDocuments::read(root, "records");
        // A record with nothing past its heading and its source is no record.
        assert_eq!(docs.sketch_text, None);

        fs::write(dir.join("sketch.md"), "x".repeat(RECORD_TEXT_LIMIT + 10)).unwrap();
        let long = ArcDocuments::read(root, "records").sketch_text.unwrap();
        assert_eq!(long.chars().count(), RECORD_TEXT_LIMIT + 1);
        assert!(long.ends_with('…'));
    }

    #[test]
    fn arc_documents_read_reports_existence_and_titles() {
        let temp = TempDir::new().unwrap();
        let root = temp.path();
        let dir = documents_dir(root, "titles");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("brief.md"), "# The brief {#brief}\n\nbody\n").unwrap();

        let docs = ArcDocuments::read(root, "titles");
        assert_eq!(docs.brief_title.as_deref(), Some("The brief"));
        assert_eq!(
            docs.brief.as_deref(),
            Some(&*dir.join("brief.md").to_string_lossy())
        );
        assert_eq!(docs.plan, None);
        assert_eq!(docs.plan_title, None);
        assert_eq!(docs.tasks, None);
        assert!(!docs.is_empty());

        fs::write(dir.join("plan.md"), "## **A plan** {#plan}\n").unwrap();
        assert_eq!(
            ArcDocuments::read(root, "titles").plan_title.as_deref(),
            Some("A plan")
        );

        fs::write(dir.join("tasks.md"), "# The task list {#tasks}\n").unwrap();
        let docs = ArcDocuments::read(root, "titles");
        assert_eq!(docs.tasks_title.as_deref(), Some("The task list"));
        assert_eq!(
            docs.tasks.as_deref(),
            Some(&*dir.join("tasks.md").to_string_lossy())
        );

        assert!(ArcDocuments::read(root, "nothing").is_empty());
    }

    /// A `/arc` door writes a brief and a task list and no plan. That arc is
    /// an arc with documents like any other — the enumerator that feeds the
    /// Changes shade must not skip it.
    #[test]
    fn a_arc_with_only_a_task_list_has_documents() {
        let temp = TempDir::new().unwrap();
        let root = temp.path();
        let dir = documents_dir(root, "tasks-only");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("tasks.md"), "# tasks {#tasks}\n").unwrap();

        assert!(!ArcDocuments::read(root, "tasks-only").is_empty());
        assert_eq!(document_arcs(root), vec!["tasks-only".to_string()]);
    }

    #[test]
    fn document_arcs_lists_directories_with_documents_only() {
        let temp = TempDir::new().unwrap();
        let root = temp.path();
        let arcs = root.join(".tug").join("arcs");
        fs::create_dir_all(arcs.join("beta")).unwrap();
        fs::write(arcs.join("beta").join("brief.md"), "# b\n").unwrap();
        fs::create_dir_all(arcs.join("alpha")).unwrap();
        fs::write(arcs.join("alpha").join("plan.md"), "# a\n").unwrap();
        // An empty directory, a directory whose name is not an arc name, and a
        // file at the top level are all skipped.
        fs::create_dir_all(arcs.join("empty")).unwrap();
        fs::create_dir_all(arcs.join("Not-A-Name")).unwrap();
        fs::write(arcs.join("Not-A-Name").join("brief.md"), "# n\n").unwrap();
        fs::write(arcs.join("loose.md"), "# l\n").unwrap();

        assert_eq!(document_arcs(root), vec!["alpha", "beta"]);
        assert!(document_arcs(temp.path().join("absent").as_path()).is_empty());
        // The unfiltered scan keeps the empty directory — it is the one a
        // door's first act leaves — and still drops what is not an arc.
        assert_eq!(document_arc_dirs(root), vec!["alpha", "beta", "empty"]);
    }

    #[test]
    fn document_argument_parse_splits_on_shape() {
        assert_eq!(
            DocumentArgument::parse("foo"),
            DocumentArgument::Name("foo".into())
        );
        for path in ["foo.md", "./foo", "a/b", "/abs", "../up", "a\\b"] {
            assert_eq!(
                DocumentArgument::parse(path),
                DocumentArgument::Path(PathBuf::from(path)),
                "{path} should parse as a path"
            );
        }
    }

    #[test]
    fn ensure_tug_excluded_makes_git_status_clean_without_a_gitignore() {
        let temp = TempDir::new().unwrap();
        let repo = temp.path().join("bare-project");
        fs::create_dir_all(&repo).unwrap();
        GitFixture::init(&repo);
        fs::write(repo.join("README.md"), "# Test\n").unwrap();
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-m", "init"]);

        let dir = repo.join(".tug").join("arcs").join("x");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("brief.md"), "# x\n").unwrap();
        assert!(!porcelain_of(&repo).is_empty(), "fixture must start dirty");

        ensure_tug_excluded(&repo);
        assert_eq!(porcelain_of(&repo), "");

        // Idempotent: a second call adds no second line.
        ensure_tug_excluded(&repo);
        let exclude = fs::read_to_string(repo.join(".git").join("info").join("exclude")).unwrap();
        assert_eq!(exclude.matches("/.tug/").count(), 1, "{exclude}");
        assert_eq!(
            exclude.matches(TUG_EXCLUDE_BLOCK_START).count(),
            1,
            "{exclude}"
        );
        assert_eq!(
            exclude.matches(TUG_EXCLUDE_BLOCK_END).count(),
            1,
            "{exclude}"
        );
    }

    /// A project whose `.gitignore` already covers `.tug` is left alone.
    #[test]
    fn ensure_tug_excluded_leaves_a_declared_project_alone() {
        let temp = TempDir::new().unwrap();
        let repo = temp.path().join("repo");
        fs::create_dir_all(&repo).unwrap();
        init_git_repo(&repo);
        let exclude = repo.join(".git").join("info").join("exclude");
        let before = fs::read_to_string(&exclude).unwrap_or_default();

        ensure_tug_excluded(&repo);

        assert_eq!(fs::read_to_string(&exclude).unwrap_or_default(), before);
    }

    /// A new arc records its card's engine beside its kind, and from then on
    /// only a card on that engine may pick it up. The refusal writes nothing,
    /// so the stop it was pressed over still stands.
    #[test]
    fn an_arc_opens_on_its_cards_engine_and_resumes_on_no_other() {
        use crate::arc::{ArcStage, ArcStopReason, append_arc_stop};
        let (_home, repo, paths) = open_arc_fixture();
        let root = repo.path();
        let by = crate::work_log::By::none();
        write_arc_document(root, "moved", "brief.md");
        let opened = open_arc_by(&paths, root, "moved", &by, Some("codex")).unwrap();
        assert_eq!(opened.record.engine.as_deref(), Some("codex"));

        append_arc_stop(
            &paths,
            root,
            "moved",
            ArcStage::Devise,
            ArcStopReason::StoppedByUser,
        )
        .unwrap();
        let refused = open_arc_by(&paths, root, "moved", &by, Some("claude")).unwrap_err();
        assert!(refused.to_string().contains("runs on OpenAI Codex"));
        let still = crate::arc::read_arc(&paths, root, "moved").unwrap();
        assert!(still.stopped.is_some(), "the stop still stands");

        let back = open_arc_by(&paths, root, "moved", &by, Some("codex")).unwrap();
        assert!(back.resumed);

        // A card that cannot say which engine it is on opens an arc that
        // names none, which reads as Claude Code's.
        write_arc_document(root, "untold", "brief.md");
        let untold = open_arc_by(&paths, root, "untold", &by, None).unwrap();
        assert_eq!(untold.record.engine, None);
    }

    /// The document is the arc's own, and the brief comes first — an arc that
    /// has reached devise opens on what it was briefed with, not on its output.
    #[test]
    fn open_arc_opens_on_the_brief_then_the_plan() {
        let (_home, repo, paths) = open_arc_fixture();
        write_arc_document(repo.path(), "plan-only", "plan.md");
        let opened = open_arc(&paths, repo.path(), "plan-only").expect("opened");
        assert_eq!(
            opened.record.document.as_deref(),
            Some(".tug/arcs/plan-only/plan.md")
        );

        let (_home, repo, paths) = open_arc_fixture();
        write_arc_document(repo.path(), "both", "brief.md");
        write_arc_document(repo.path(), "both", "plan.md");
        let opened = open_arc(&paths, repo.path(), "both").expect("opened");
        assert_eq!(
            opened.record.document.as_deref(),
            Some(".tug/arcs/both/brief.md")
        );
    }

    /// The bare door writes a brief and a task list, and the arc opens on the
    /// brief — the task list is the ledger, not the document the stages read
    /// for intent.
    #[test]
    fn a_plain_arc_opens_on_the_brief() {
        let (_home, repo, paths) = open_arc_fixture();
        write_arc_document(repo.path(), "both-docs", "brief.md");
        write_arc_document(repo.path(), "both-docs", "tasks.md");
        let opened = open_arc(&paths, repo.path(), "both-docs").unwrap();
        assert_eq!(
            opened.record.document.as_deref(),
            Some(".tug/arcs/both-docs/brief.md")
        );
        assert_eq!(opened.record.kind, Some(crate::arc::ArcKind::Plain));
    }

    /// **The opening records the kind its documents name ([B04]).** Table T01
    /// in one test: a task list with no plan beside it is the plain shape the
    /// door leaves after settling the steps itself, and every other document
    /// set is planned, because `plan.md` outranks `tasks.md` here exactly as
    /// it does for `ledger_file`.
    #[test]
    fn opening_an_arc_records_the_kind_its_documents_name() {
        let planned = Some(crate::arc::ArcKind::Planned);
        let plain = Some(crate::arc::ArcKind::Plain);
        for (documents, expected) in [
            (&["brief.md"][..], planned),
            (&["plan.md"][..], planned),
            (&["tasks.md"][..], plain),
            (&["brief.md", "tasks.md"][..], plain),
            (&["brief.md", "plan.md"][..], planned),
            (&["plan.md", "tasks.md"][..], planned),
            (&["brief.md", "plan.md", "tasks.md"][..], planned),
        ] {
            let (_home, repo, paths) = open_arc_fixture();
            for document in documents {
                write_arc_document(repo.path(), "table", document);
            }
            let opened = open_arc(&paths, repo.path(), "table").unwrap();
            assert_eq!(opened.record.kind, expected, "documents {documents:?}");
        }
    }

    /// **A resume does not re-derive the kind.** The record is the arc's
    /// identity, and a second `arc run` over an arc already open is a resume
    /// of that arc, not a second one wearing a different progression — so a
    /// task list written after the opening does not turn a planned arc plain.
    #[test]
    fn a_resume_keeps_the_kind_the_opening_recorded() {
        let (_home, repo, paths) = open_arc_fixture();
        write_arc_document(repo.path(), "settled", "brief.md");
        open_arc(&paths, repo.path(), "settled").unwrap();
        write_arc_document(repo.path(), "settled", "tasks.md");
        let reopened = open_arc(&paths, repo.path(), "settled").unwrap();
        assert!(!reopened.started);
        assert_eq!(reopened.record.kind, Some(crate::arc::ArcKind::Planned));
    }

    /// A task list alone still opens an arc: the wheel has a document to read
    /// and a ledger to walk, which is all opening requires.
    #[test]
    fn a_task_list_alone_opens_an_arc() {
        let (_home, repo, paths) = open_arc_fixture();
        write_arc_document(repo.path(), "tasks-only", "tasks.md");
        let opened = open_arc(&paths, repo.path(), "tasks-only").unwrap();
        assert_eq!(
            opened.record.document.as_deref(),
            Some(".tug/arcs/tasks-only/tasks.md")
        );
        assert_eq!(opened.record.kind, Some(crate::arc::ArcKind::Plain));
    }

    /// The property [P01] and [P02] both rest on: a validated name is one safe
    /// directory component, and cannot be mistaken for a path. A later
    /// loosening of the validator fails here rather than in a path join.
    #[test]
    fn a_validated_arc_name_is_one_safe_directory_component() {
        for bad in ["a/b", "a\\b", "..", ".hidden", "foo.md", "/abs"] {
            assert!(
                validate_arc_name(bad).is_err(),
                "{bad} must not be a valid arc name"
            );
        }
        for good in ["foo-bar", "at0473-adopter", "arc-documents"] {
            assert!(validate_arc_name(good).is_ok(), "{good} should validate");
        }
    }
}
