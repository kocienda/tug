//! The brief record: a brief's own id, every path it has had, the sketches it
//! came from, who wrote it, and the commits that changed it.
//!
//! ```text
//! <project_state_dir>/briefs/
//!     briefs.lock
//!     <id>/brief.json
//! ```
//!
//! A brief is a file in the project, and a path is what a person types, so a
//! cycle used to name its briefs by path, and a rename broke the link. The
//! record gives the brief an identity of its own, kept outside the project
//! beside the sketch store: eight lowercase hex characters, unique across
//! every checkout's store under the data root.
//!
//! The brief carries its id too, as one comment line at the top of the file
//! (`<!-- tug-brief: <id> -->`), written only by [`record`], which is what the
//! brief skill's verb runs. A brief is found by that line first, then by its
//! path, then by following git's rename detection from the record's last
//! path, because each alone fails: a hand edit drops the line, and heavy
//! edits defeat the detection.
//!
//! [`ensure`] is how every other writer reaches a brief's record. It finds or
//! mints one and never opens the brief for write, so a reader such as the
//! bring-forward of an old cycle never dirties a tracked file in the user's
//! tree.
//!
//! Locks are taken in the one order [`crate::record_lock`] states: the store's
//! `briefs.lock`, then one record's `brief.json.lock`, then the work log's.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tugcore::instance::Paths;
use tugtool_core::paths::project_state_dir_at;
use tugtool_core::session::now_iso8601;

use crate::error::ArcError;
use crate::ops::{first_heading, main_repo_root};
use crate::record_lock::{LockMode, hold};
use crate::record_store::{self, canonical_dir, project_dir_of, valid_id, write_atomically};
use crate::record_version::{BASE_VERSION, Extra, refuse_newer, unversioned};
use crate::spike_record::SpikeRecord;
#[cfg(test)]
use crate::work_log::Privacy;
use crate::work_log::{self, By, WorkKind, WorkObject};

/// The record file in each brief's directory.
pub const BRIEF_JSON: &str = "brief.json";

/// The file a record merged into another leaves in its place: the id it went
/// into, and the record as it was ([`merge`]).
pub const MERGED_JSON: &str = "merged.json";

/// The file a writer of one brief's record locks.
const BRIEF_LOCK: &str = "brief.json.lock";

/// The file a writer locks in the store root while it finds or mints a record,
/// so two writers recording one path end with one record.
const STORE_LOCK: &str = "briefs.lock";

/// One path a brief has had, and when it was first seen there.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BriefPath {
    pub path: String,
    pub at: String,
}

/// One commit that changed the brief.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BriefVersion {
    pub sha: String,
    /// The commit's time, in UTC.
    pub at: String,
}

/// A brief's record: its `brief.json`, and where it lies.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BriefRecord {
    /// The record's version ([`crate::record_version`]); 1 when absent.
    #[serde(default = "unversioned")]
    pub version: u32,
    pub id: String,
    pub created: String,
    /// The checkout the brief belongs to, in the gateway's canonical form.
    pub project_dir: String,
    /// The current path, relative to the project root.
    pub path: String,
    /// Every path it has had, oldest first, the current one last.
    #[serde(default)]
    pub paths: Vec<BriefPath>,
    /// The file's first heading, refreshed whenever the record is reached.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// The sketches it came from, by id.
    #[serde(default)]
    pub sketches: Vec<String>,
    /// The session that wrote it; `None` when that session is private or
    /// nothing said which session it was.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub written_by: Option<String>,
    /// One per commit that changed it, oldest first.
    #[serde(default)]
    pub versions: Vec<BriefVersion>,
    /// What became of it, when somebody said: set by [`settle`] and by
    /// nothing else, because only the user knows it. Absent reads as open,
    /// or as done when a joined arc carried it ([`standing`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub settled: Option<Settlement>,
    /// What its Exit section says it spawns, read each time it is recorded.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exit: Option<ExitReading>,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
    /// The record's directory. Read from where it was found, never stored.
    #[serde(skip)]
    pub dir: PathBuf,
}

impl BriefRecord {
    /// When the record last changed: its newest version, its newest path, or
    /// its creation, whichever is latest.
    pub fn updated(&self) -> &str {
        let mut latest = self.created.as_str();
        for at in self
            .versions
            .iter()
            .map(|v| v.at.as_str())
            .chain(self.paths.iter().map(|p| p.at.as_str()))
        {
            if at > latest {
                latest = at;
            }
        }
        latest
    }

    /// The brief's checkout, when it is not the one at `project`, canonical:
    /// what an entry of a cycle there keeps beside the brief.
    pub(crate) fn project_from(&self, project: &str) -> Option<String> {
        (self.project_dir != project).then(|| self.project_dir.clone())
    }

    /// The brief's path as the checkout at `project` names it: relative in
    /// its own, absolute from any other.
    pub(crate) fn path_from(&self, project: &str) -> String {
        match self.project_dir == project {
            true => self.path.clone(),
            false => absolute(&self.project_dir, &self.path),
        }
    }
}

/// `path`, relative to the checkout at `project`, from its root down.
fn absolute(project: &str, path: &str) -> String {
    Path::new(project).join(path).to_string_lossy().into_owned()
}

/// What [`ensure`] or [`record`] did.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BriefOutcome {
    pub id: String,
    /// The brief's current path, relative to the root of its own project.
    pub path: String,
    /// The checkout the brief belongs to, canonical, when the call was made
    /// in another: its record is in that checkout's store.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
    /// Whether this call minted the record.
    pub minted: bool,
    /// The path the record held before this call found the brief at a new one.
    pub moved_from: Option<String>,
    /// Whether this call wrote the id line into the brief.
    pub id_line_written: bool,
}

impl BriefOutcome {
    /// The checkout whose store holds the record, for a call made in `repo`.
    pub fn home(&self, repo: &Path) -> PathBuf {
        self.project
            .as_deref()
            .map_or_else(|| repo.to_path_buf(), PathBuf::from)
    }

    /// The brief's path as the checkout the call was made in names it:
    /// relative in its own, absolute from any other.
    pub(crate) fn path_here(&self) -> String {
        match &self.project {
            None => self.path.clone(),
            Some(project) => absolute(project, &self.path),
        }
    }
}

/// What became of a brief.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Outcome {
    /// Its work is still to do.
    Open,
    /// Its work is done.
    Done,
    /// Its finding is real and the answer is to do nothing.
    Wontfix,
    /// Other work took its place: [`Settlement::replaced_by`] names it.
    Replaced,
}

impl Outcome {
    /// The outcome's spelling, the same word its serde form writes.
    pub fn as_str(self) -> &'static str {
        match self {
            Outcome::Open => "open",
            Outcome::Done => "done",
            Outcome::Wontfix => "wontfix",
            Outcome::Replaced => "replaced",
        }
    }
}

/// The user's word on what became of a brief, as [`settle`] stored it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Settlement {
    pub outcome: Outcome,
    /// What replaced it, for [`Outcome::Replaced`] alone: `arc:<name>` or
    /// `brief:<id>`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub replaced_by: Option<String>,
    /// When it was said.
    pub at: String,
}

/// What a brief's Exit section says it spawns, by the four exits the brief
/// skeleton offers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ExitKind {
    Arc,
    Spike,
    Wontfix,
    Briefs,
    /// An Exit whose opening phrase names none of the four, or no Exit.
    Unknown,
}

impl ExitKind {
    /// The kind's spelling, the same word its serde form writes.
    pub fn as_str(self) -> &'static str {
        match self {
            ExitKind::Arc => "arc",
            ExitKind::Spike => "spike",
            ExitKind::Wontfix => "wontfix",
            ExitKind::Briefs => "briefs",
            ExitKind::Unknown => "unknown",
        }
    }
}

/// A brief's Exit, as [`read_exit`] reads it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExitReading {
    pub kind: ExitKind,
    /// Whether the opening phrase promises more than one piece: several
    /// arcs, or a spike and then arcs. One brief carries one arc, so such a
    /// brief's other pieces are promised, each a stub.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub several: bool,
    /// The opening phrase it was read from, as written; empty with no Exit.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub phrase: String,
    /// The Exit's whole opening line, as written: where a spike's directory
    /// is named, often in the sentence after the phrase. Empty with no Exit,
    /// and on a record read before it was kept.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub opening: String,
}

/// Read the kind of a brief's Exit from its opening phrase: the bold phrase
/// its first line opens with, or, with none, the first line up to its first
/// stop. Never refuses: an Exit that cannot be read, or none, is
/// [`ExitKind::Unknown`].
pub fn read_exit(text: &str) -> ExitReading {
    let mut lines = text.lines().skip_while(|l| !is_exit_heading(l)).skip(1);
    let first = lines.find(|l| !l.trim().is_empty()).map(str::trim);
    let Some(first) = first.filter(|l| !l.starts_with('#')) else {
        return ExitReading {
            kind: ExitKind::Unknown,
            several: false,
            phrase: String::new(),
            opening: String::new(),
        };
    };
    let first = first.trim_start_matches(['>', ' ']);
    let phrase = match first.strip_prefix("**").and_then(|r| r.split_once("**")) {
        Some((bold, _)) => bold,
        None => first
            .split(['.', ',', ':', '—', ';'])
            .next()
            .unwrap_or_default(),
    };
    let phrase = phrase.trim().trim_end_matches(['.', ',', ':', ';']).trim();
    let lower = phrase.to_lowercase();
    // The kind is the phrase's head: what it names before any `, then …`.
    let head = lower
        .split([',', '.', ':', ';', '—', '('])
        .next()
        .unwrap_or_default()
        .trim();
    let words: Vec<&str> = head.split_whitespace().collect();
    let names = |w: &str| words.iter().any(|x| x.trim_matches('*') == w);
    let kind = if names("spike") {
        ExitKind::Spike
    } else if names("wontfix") || head.contains("won't fix") || head.starts_with("a wont") {
        ExitKind::Wontfix
    } else if names("brief") || names("briefs") {
        ExitKind::Briefs
    } else if names("arc") || names("arcs") {
        ExitKind::Arc
    } else {
        ExitKind::Unknown
    };
    let several = names("arcs") || lower.contains(" then ") || lower.contains(", then");
    ExitReading {
        kind,
        several: several && kind != ExitKind::Briefs,
        phrase: phrase.to_string(),
        opening: first.to_string(),
    }
}

/// The Exit of `record`. A record made before Exits were read, or before
/// their opening line was kept, has it read from the file, in the brief's own
/// checkout.
pub fn exit_of(record: &BriefRecord) -> ExitReading {
    match &record.exit {
        Some(exit) if !exit.opening.is_empty() || exit.phrase.is_empty() => exit.clone(),
        kept => match (
            fs::read_to_string(Path::new(&record.project_dir).join(&record.path)),
            kept,
        ) {
            (Ok(text), _) => read_exit(&text),
            (Err(_), Some(exit)) => exit.clone(),
            (Err(_), None) => read_exit(""),
        },
    }
}

/// Whether `line` is a brief's Exit heading: a second-level heading whose
/// text is `Exit`, with or without an anchor.
fn is_exit_heading(line: &str) -> bool {
    line.strip_prefix("## ")
        .map(|h| h.split('{').next().unwrap_or_default().trim())
        .is_some_and(|h| h.eq_ignore_ascii_case("exit"))
}

/// `<project_state_dir>/briefs`.
pub fn brief_root(paths: &Paths, repo: &Path) -> PathBuf {
    project_state_dir_at(paths, repo).join("briefs")
}

/// The id a brief's text carries, when its first non-empty line is exactly
/// `<!-- tug-brief: <id> -->`. Whitespace inside the comment is tolerated; a
/// line anywhere but first is not an id line.
pub fn id_line(text: &str) -> Option<&str> {
    let first = text.lines().find(|l| !l.trim().is_empty())?.trim();
    let inner = first.strip_prefix("<!--")?.strip_suffix("-->")?.trim();
    let id = inner.strip_prefix("tug-brief:")?.trim();
    valid_id(id).then_some(id)
}

/// The id line for `id`, as it is written.
fn id_line_text(id: &str) -> String {
    format!("<!-- tug-brief: {id} -->")
}

/// Write the id line for `id` above the first line of `file`, unless the file
/// already carries it. A file carrying another id, a copy's or another
/// checkout's, has that line replaced. Returns whether it wrote.
fn write_id_line(file: &Path, id: &str) -> Result<bool, ArcError> {
    let text =
        fs::read_to_string(file).map_err(|e| ArcError::io("could not read the brief", file, e))?;
    let written = match id_line(&text) {
        Some(carried) if carried == id => return Ok(false),
        Some(_) => {
            // The id line is the first non-empty line; keep what follows it.
            let start = text.len() - text.trim_start().len();
            let rest = &text[start..];
            let after = rest.find('\n').map_or("", |at| &rest[at + 1..]);
            format!("{}{}\n{after}", &text[..start], id_line_text(id))
        }
        None => format!("{}\n{text}", id_line_text(id)),
    };
    write_atomically(file, written.as_bytes(), "brief")?;
    Ok(true)
}

/// A brief path as the record keeps it: trimmed, any leading `./` taken off,
/// and a path inside the checkout made relative to its root. A path outside
/// the checkout, as a Briefs Directory set elsewhere gives, is kept absolute
/// in the gateway's form ([L29]). A path inside an arc's worktree is the path
/// it has in that tree, since a worktree is a second checkout of the same
/// commits and its copy of a brief is the brief, not a copy of it. Refused
/// when empty or the root itself.
pub(crate) fn relative_path(repo: &Path, brief: &str) -> Result<String, ArcError> {
    let brief = crate::cycle::normal_brief(brief);
    if brief.is_empty() {
        return Err(ArcError::Refused("no brief path was given".into()));
    }
    let given = Path::new(brief);
    let climbs = given
        .components()
        .any(|c| matches!(c, std::path::Component::ParentDir));
    if !given.is_absolute() && !climbs {
        return Ok(in_its_tree(brief).to_string());
    }
    let root = main_repo_root(repo);
    let full = lexical(&root.join(given));
    let canonical = gateway;
    let inside = full
        .strip_prefix(&root)
        .ok()
        .map(Path::to_path_buf)
        .or_else(|| {
            canonical(&full)
                .strip_prefix(canonical(&root))
                .ok()
                .map(Path::to_path_buf)
        });
    match inside {
        Some(rel) if !rel.as_os_str().is_empty() => {
            Ok(in_its_tree(&rel.to_string_lossy()).to_string())
        }
        Some(_) => Err(ArcError::Refused(format!(
            "{brief} is the checkout's root, not a brief"
        ))),
        None => Ok(canonical(&full).to_string_lossy().into_owned()),
    }
}

/// `rel`, relative to the main checkout's root, read relative to the arc
/// worktree it is under: `.tug/worktrees/<arc>/briefs/<name>.md`, or the
/// legacy `.tugtree/<dir>/briefs/<name>.md`, is `briefs/<name>.md`. Any other
/// path, and a worktree's own directory, is returned as it is.
fn in_its_tree(rel: &str) -> &str {
    let Some(rest) = rel
        .strip_prefix(".tug/worktrees/")
        .or_else(|| rel.strip_prefix(".tugtree/"))
    else {
        return rel;
    };
    match rest.split_once('/') {
        Some((tree, inner)) if !tree.is_empty() && !inner.is_empty() => inner,
        _ => rel,
    }
}

/// `path` in the gateway's form ([L29]), for a path that may no longer be on
/// disk: its deepest ancestor that is, resolved, and the rest as written.
fn gateway(path: &Path) -> PathBuf {
    let mut base = path;
    let mut rest: Vec<&std::ffi::OsStr> = Vec::new();
    while !base.exists() {
        let (Some(parent), Some(name)) = (base.parent(), base.file_name()) else {
            return path.to_path_buf();
        };
        rest.push(name);
        base = parent;
    }
    let mut out = tugcore::pathform::resolve_to_claude_form(base);
    for name in rest.into_iter().rev() {
        out.push(name);
    }
    out
}

/// `path` with each `.` dropped and each `..` folding the part before it,
/// without asking the file system.
fn lexical(path: &Path) -> PathBuf {
    use std::path::Component;
    let mut out = PathBuf::new();
    for c in path.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other),
        }
    }
    out
}

/// Whether the file at `path` under `root` still carries the id line of
/// `id`: the record's own file is still where the record says, so another
/// file carrying that id is a copy of it. A file there carrying another id,
/// or none, is not the record's, as after two briefs trade names.
fn still_holds(root: &Path, path: &str, id: &str) -> bool {
    fs::read_to_string(root.join(path))
        .ok()
        .is_some_and(|text| id_line(&text) == Some(id))
}

/// The other checkout `path` lies in, with its path there. `None` for a path
/// in `repo`'s own checkout, and for one in no checkout.
fn other_checkout(repo: &Path, path: &str) -> Option<(PathBuf, String)> {
    let rel = relative_path(repo, path).ok()?;
    let file = Path::new(&rel);
    if !file.is_absolute() {
        return None;
    }
    let top = file.ancestors().skip(1).find(|d| d.join(".git").exists())?;
    let home = main_repo_root(top);
    if project_dir_of(&home) == project_dir_of(repo) {
        return None;
    }
    let there = relative_path(&home, &rel).ok()?;
    (!Path::new(&there).is_absolute()).then_some((home, there))
}

/// [`other_checkout`], refused when no brief is there: a path in this
/// checkout may name a brief since deleted, but one in another is only ever
/// named to reach a brief that is there.
fn brief_elsewhere(repo: &Path, path: &str) -> Result<Option<(PathBuf, String)>, ArcError> {
    match other_checkout(repo, path) {
        Some((home, there)) if !home.join(&there).is_file() => Err(ArcError::Refused(format!(
            "no brief at {}",
            home.join(&there).display()
        ))),
        found => Ok(found),
    }
}

/// Refuse a brief no cycle entry can hold: an empty path, one in no checkout,
/// and one in another checkout with no file there. Returns the path trimmed.
pub(crate) fn placeable(repo: &Path, path: &str) -> Result<String, ArcError> {
    let path = crate::cycle::normal_brief(path);
    if path.is_empty() {
        return Err(ArcError::Refused("an entry needs a brief".into()));
    }
    let rel = relative_path(repo, path)?;
    if brief_elsewhere(repo, path)?.is_none() && Path::new(&rel).is_absolute() {
        return Err(ArcError::Refused(format!(
            "{path} is in no project's checkout, so no arc can run on it"
        )));
    }
    Ok(path.to_string())
}

/// The other checkout the brief at `path` belongs to, with its path there,
/// when `path` lies outside `repo`'s checkout, inside another, and that
/// checkout's own store records it.
///
/// An id line is honoured only from the store of the checkout the file is
/// in ([`resolve`]), so a brief named by its absolute path in another
/// project is that project's brief, while a copy of it in this one is a
/// brief of its own. `None` for a path in this checkout, a file in no
/// checkout, and a brief the other checkout has no record of.
pub fn home_elsewhere(paths: &Paths, repo: &Path, path: &str) -> Option<(PathBuf, String)> {
    let (home, there) = other_checkout(repo, path)?;
    resolve(paths, &home, &there)?;
    Some((home, there))
}

/// The record of the brief `path` names, in whichever checkout it belongs
/// to: another checkout's own record when `path` lies in it
/// ([`home_elsewhere`]), else this checkout's.
pub fn resolve_anywhere(paths: &Paths, repo: &Path, path: &str) -> Option<BriefRecord> {
    match home_elsewhere(paths, repo, path) {
        Some((home, there)) => resolve(paths, &home, &there),
        None => resolve(paths, repo, path),
    }
}

/// Find the record of the brief at `path`, without minting one: by the
/// file's id line, then by the record's current path, then by following a
/// rename from a record whose path is gone from disk. A record found at a
/// new path is recorded as moved there.
pub fn resolve(paths: &Paths, repo: &Path, path: &str) -> Option<BriefRecord> {
    resolve_moving(paths, repo, path).map(|(record, _)| record)
}

/// [`resolve`], and the path the record held before when it moved.
fn resolve_moving(paths: &Paths, repo: &Path, path: &str) -> Option<(BriefRecord, Option<String>)> {
    let rel = relative_path(repo, path).ok()?;
    let record = look(paths, repo, &rel)?;
    Some(moved_if_new(record, &rel, &project_dir_of(repo)))
}

/// The record of the brief at `rel`, as [`resolve`] finds it, as it is stored:
/// a record found at a new path still holds the old one. Writes nothing.
fn look(paths: &Paths, repo: &Path, rel: &str) -> Option<BriefRecord> {
    let root = main_repo_root(repo);
    let file = root.join(rel);
    let text = fs::read_to_string(&file).ok();
    let carried = text.as_deref().and_then(id_line);

    if let Some(id) = carried {
        // Only this checkout's store answers an id line: one copied from
        // another project names a record that is not this brief's.
        if let Some(record) = read_record(&brief_root(paths, repo).join(id)) {
            // The original still in its place makes this file a copy, with
            // a record of its own.
            if record.path == rel || !still_holds(&root, &record.path, id) {
                return Some(record);
            }
        }
    }

    let records = briefs(paths, repo);
    if let Some(record) = records.iter().find(|r| r.path == rel) {
        return Some(record.clone());
    }

    text.as_ref()?;
    // Only a record whose path is gone can have been renamed, and nothing
    // under `.tug/` is tracked: every joined arc's own brief is gone from disk.
    let candidates: Vec<&BriefRecord> = records
        .iter()
        .filter(|r| !r.path.starts_with(".tug/") && !root.join(&r.path).exists())
        .collect();
    if candidates.is_empty() {
        return None;
    }
    let since = candidates
        .iter()
        .filter_map(|r| r.paths.last().map(|p| p.at.as_str()))
        .min();
    let froms: Vec<&str> = candidates.iter().map(|r| r.path.as_str()).collect();
    let followed = follow_renames(&root, &froms, since);
    candidates
        .iter()
        .zip(followed)
        .find(|(r, to)| to.as_deref() == Some(rel) && carried.is_none_or(|id| id == r.id))
        .map(|(r, _)| (*r).clone())
}

/// Whether `record`, found at `rel` in the checkout `here`, has moved there:
/// that is not its path, the file at its path is no longer its own, and it
/// belongs to this checkout. A record whose file is still in its place has
/// not moved: the file at `rel` is a copy.
fn has_moved(record: &BriefRecord, rel: &str, here: &str) -> bool {
    record.path != rel
        && record.project_dir == here
        && !still_holds(Path::new(&record.project_dir), &record.path, &record.id)
}

/// `record` found at `rel`: when it moved there ([`has_moved`]), the move is
/// written and the old path returned beside it.
fn moved_if_new(record: BriefRecord, rel: &str, here: &str) -> (BriefRecord, Option<String>) {
    if !has_moved(&record, rel, here) {
        return (record, None);
    }
    let from = record.path.clone();
    let dir = record.dir.clone();
    let moved = update(&dir, |r| {
        if r.path == rel {
            return false;
        }
        r.path = rel.to_string();
        r.paths.push(BriefPath {
            path: rel.to_string(),
            at: now_iso8601(),
        });
        true
    });
    match moved {
        Ok(Some(record)) => (record, Some(from)),
        Ok(None) => (record, None),
        Err(e) => {
            eprintln!("could not record the brief's move to {rel}: {e}");
            (record, None)
        }
    }
}

/// Where each of `froms` went, following renames through committed history
/// since `since` and then through what is staged, in one walk for all of
/// them. A destination that is not on disk is no answer. A git failure is no
/// answer for any.
pub fn follow_renames(root: &Path, froms: &[&str], since: Option<&str>) -> Vec<Option<String>> {
    #[cfg(test)]
    tests::RENAME_WALKS.with(|n| n.set(n.get() + 1));
    let mut current: Vec<String> = froms.iter().map(|f| f.to_string()).collect();
    let since_arg = since.map(|s| format!("--since={s}"));
    let mut log_args = vec![
        "log",
        "-M",
        "--diff-filter=R",
        "--name-status",
        "--format=",
        "--reverse",
    ];
    if let Some(arg) = since_arg.as_deref() {
        log_args.push(arg);
    }
    log_args.push("HEAD");
    let staged = ["diff", "--cached", "-M", "--diff-filter=R", "--name-status"];
    for args in [&log_args[..], &staged[..]] {
        let Some(out) = git_text(root, args) else {
            continue;
        };
        for line in out.lines() {
            let mut fields = line.split('\t');
            let (Some(status), Some(old), Some(new)) =
                (fields.next(), fields.next(), fields.next())
            else {
                continue;
            };
            if !status.starts_with('R') {
                continue;
            }
            for c in current.iter_mut().filter(|c| c.as_str() == old) {
                *c = new.to_string();
            }
        }
    }
    current
        .into_iter()
        .zip(froms)
        .map(|(to, from)| (to != *from && root.join(&to).exists()).then_some(to))
        .collect()
}

/// Where the brief at `from` went, by [`follow_renames`] over all of history.
pub fn follow_rename(root: &Path, from: &str) -> Option<String> {
    follow_renames(root, &[from], None).pop().flatten()
}

/// Find or mint the record of the brief at `path`, never writing the brief.
///
/// A miss mints a record, adopting the id the file's id line carries when no
/// store holds it. A path with no file is recorded all the same: an entry may
/// name a brief that has since been deleted, or an arc's own brief after its
/// join. `written_by` is set only when the record is minted, and never for a
/// private session.
///
/// A brief that lies in another checkout is found or minted in that
/// checkout's store, never this one's, and must be there. The outcome names
/// the checkout.
pub fn ensure(paths: &Paths, repo: &Path, path: &str, by: &By) -> Result<BriefOutcome, ArcError> {
    ensure_as(paths, repo, path, by, None)
}

/// [`ensure`], minting a new record under `id` when one is given, no store
/// holds it, and the file carries no id of its own to adopt.
pub(crate) fn ensure_as(
    paths: &Paths,
    repo: &Path,
    path: &str,
    by: &By,
    id: Option<&str>,
) -> Result<BriefOutcome, ArcError> {
    if let Some((home, there)) = brief_elsewhere(repo, path)? {
        let found = ensure_as(paths, &home, &there, by, id)?;
        return Ok(BriefOutcome {
            project: Some(project_dir_of(&home)),
            ..found
        });
    }
    let rel = relative_path(repo, path)?;
    crate::log::refuse_unredirected_temp_repo(paths, repo);
    let store = brief_root(paths, repo);
    fs::create_dir_all(&store)
        .map_err(|e| ArcError::io("could not create the brief store", &store, e))?;
    let held = hold(&store, STORE_LOCK, LockMode::Wait)?;

    let file = main_repo_root(repo).join(&rel);
    let text = fs::read_to_string(&file).ok();
    let title = text.as_deref().and_then(first_heading);
    // The Exit is read wherever the brief is reached, so a brief first met
    // by a placement is known as a spike's before any arc is put on it.
    let exit = text.as_deref().map(read_exit);

    let outcome = match resolve_moving(paths, repo, &rel) {
        Some((record, moved_from)) => {
            let id = record.id.clone();
            if text.is_some()
                && (record.title != title || record.exit != exit)
                && record.project_dir == project_dir_of(repo)
            {
                let title = title.clone();
                let exit = exit.clone();
                if let Err(e) = update(&record.dir, move |r| {
                    let changed = r.title != title || r.exit != exit;
                    r.title = title.clone();
                    r.exit = exit.clone();
                    changed
                }) {
                    eprintln!("could not refresh brief {id}'s title: {e}");
                }
            }
            if let Some(from) = &moved_from {
                log_line(
                    paths,
                    repo,
                    WorkKind::BriefRecorded,
                    &id,
                    serde_json::json!({ "path": record.path, "moved_from": from, "title": title.as_ref().or(record.title.as_ref()) }),
                    by,
                );
            }
            BriefOutcome {
                id,
                path: record.path,
                project: None,
                minted: false,
                moved_from,
                id_line_written: false,
            }
        }
        None => {
            let record = new_record(paths, repo, &rel, text.as_deref(), by, id);
            let id = record.id.clone();
            write_record(&record)?;
            log_line(
                paths,
                repo,
                WorkKind::BriefRecorded,
                &id,
                serde_json::json!({ "path": rel, "title": record.title }),
                by,
            );
            BriefOutcome {
                id,
                path: rel,
                project: None,
                minted: true,
                moved_from: None,
                id_line_written: false,
            }
        }
    };
    drop(held);
    Ok(outcome)
}

/// A new record for the brief at `rel` whose text is `text`, not yet written:
/// it adopts the id the text carries when no store holds it, else takes `id`
/// on the same terms, else a fresh one.
fn new_record(
    paths: &Paths,
    repo: &Path,
    rel: &str,
    text: Option<&str>,
    by: &By,
    id: Option<&str>,
) -> BriefRecord {
    let id = [text.and_then(id_line), id]
        .into_iter()
        .flatten()
        .find(|id| find_brief(paths, id).is_empty())
        .map_or_else(|| mint_id(paths), str::to_string);
    let now = now_iso8601();
    BriefRecord {
        version: BASE_VERSION,
        extra: Extra::new(),
        created: now.clone(),
        project_dir: project_dir_of(repo),
        path: rel.to_string(),
        paths: vec![BriefPath {
            path: rel.to_string(),
            at: now,
        }],
        title: text.and_then(first_heading),
        sketches: Vec::new(),
        written_by: by.public_session().map(str::to_owned),
        versions: Vec::new(),
        settled: None,
        exit: text.map(read_exit),
        dir: brief_root(paths, repo).join(&id),
        id,
    }
}

/// The record [`ensure`] would leave for the brief at `path`, writing
/// nothing, so a caller can settle every refusal against it first. A brief
/// with no record is given the id it would be minted under; hand that id to
/// [`ensure_as`] or [`record_as`] to have it kept.
pub(crate) fn foresee(
    paths: &Paths,
    repo: &Path,
    path: &str,
    by: &By,
) -> Result<BriefRecord, ArcError> {
    if let Some((home, there)) = brief_elsewhere(repo, path)? {
        return foresee(paths, &home, &there, by);
    }
    let rel = relative_path(repo, path)?;
    let text = fs::read_to_string(main_repo_root(repo).join(&rel)).ok();
    let Some(mut record) = look(paths, repo, &rel) else {
        return Ok(new_record(paths, repo, &rel, text.as_deref(), by, None));
    };
    refuse_newer("brief", &record.id, record.version)?;
    let here = project_dir_of(repo);
    if has_moved(&record, &rel, &here) {
        record.path = rel;
    }
    if let Some(text) = text.filter(|_| record.project_dir == here) {
        record.title = first_heading(&text);
        record.exit = Some(read_exit(&text));
    }
    Ok(record)
}

/// Refuse what [`record`] refuses: no brief at `path` that can be read, or a
/// name in `sketches` that is no sketch id. Returns the brief's path as the
/// record keeps it, or an absolute one for a brief in another checkout.
pub(crate) fn recordable(repo: &Path, path: &str, sketches: &[String]) -> Result<String, ArcError> {
    let rel = relative_path(repo, path)?;
    let file = main_repo_root(repo).join(&rel);
    if !file.is_file() {
        return Err(ArcError::Refused(format!("no brief at {rel}")));
    }
    fs::read_to_string(&file).map_err(|e| ArcError::io("could not read the brief", &file, e))?;
    for sketch in sketches {
        if !valid_id(sketch) {
            return Err(ArcError::Refused(format!(
                "{sketch} is not a sketch id: eight lowercase hex characters"
            )));
        }
    }
    Ok(rel)
}

/// Record the brief at `path`: [`ensure`] its record, write the id line into
/// the file when it has none, and add `sketches` to the ones it came from.
/// Refused when there is no file at the path.
///
/// A brief in another checkout is recorded in that checkout, as [`ensure`]
/// finds it there.
///
/// This is the one writer of the id line, and the brief skill's verb is the
/// one caller that should reach it.
pub fn record(
    paths: &Paths,
    repo: &Path,
    path: &str,
    sketches: &[String],
    by: &By,
) -> Result<BriefOutcome, ArcError> {
    record_as(paths, repo, path, sketches, by, None)
}

/// [`record`], minting under `id` as [`ensure_as`] does.
pub(crate) fn record_as(
    paths: &Paths,
    repo: &Path,
    path: &str,
    sketches: &[String],
    by: &By,
    id: Option<&str>,
) -> Result<BriefOutcome, ArcError> {
    if let Some((home, there)) = brief_elsewhere(repo, path)? {
        let done = record_as(paths, &home, &there, sketches, by, id)?;
        return Ok(BriefOutcome {
            project: Some(project_dir_of(&home)),
            ..done
        });
    }
    let rel = recordable(repo, path, sketches)?;
    let file = main_repo_root(repo).join(&rel);
    let mut outcome = ensure_as(paths, repo, &rel, by, id)?;
    let found = find_brief(paths, &outcome.id);
    let dir = found
        .into_iter()
        .map(|(_, r)| r.dir)
        .find(|d| d.starts_with(brief_root(paths, repo)))
        .unwrap_or_else(|| brief_root(paths, repo).join(&outcome.id));
    let _held = hold(&dir, BRIEF_LOCK, LockMode::Wait)?;
    outcome.id_line_written = write_id_line(&file, &outcome.id)?;
    let exit = fs::read_to_string(&file).ok().map(|text| read_exit(&text));
    if let Some(mut current) = read_record(&dir) {
        let before = current.sketches.len();
        for sketch in sketches {
            if !current.sketches.contains(sketch) {
                current.sketches.push(sketch.clone());
            }
        }
        let exit_changed = exit.is_some() && current.exit != exit;
        if exit_changed {
            current.exit = exit;
        }
        if current.sketches.len() != before || exit_changed {
            write_record(&current)?;
        }
    }
    Ok(outcome)
}

/// Say what became of brief `id`: [`Outcome::Replaced`] takes `replaced_by`,
/// the work that took its place, and every other outcome refuses one.
/// `replaced_by` is a brief, by id or by path in the brief's checkout, or an
/// arc by name. Settling a brief open again is how a settlement is taken
/// back. Returns the record as it now stands.
pub fn settle(
    paths: &Paths,
    id: &str,
    outcome: Outcome,
    replaced_by: Option<&str>,
    by: &By,
) -> Result<BriefRecord, ArcError> {
    let record = one_record(paths, id)?;
    let project = PathBuf::from(&record.project_dir);
    // The brief of a spike stands as the spike does, so one place says it.
    if outcome != Outcome::Open {
        if let Some(spike) = crate::spike_record::spike_on_brief(paths, &project, &record.id) {
            return Err(ArcError::Refused(format!(
                "brief {} is what spike {} was written up in, and stands as it does: answer it with `tugtool spike choose {}`, or give it up with `tugtool spike drop {}`",
                record.path, spike.id, spike.id, spike.id
            )));
        }
    }
    let replaced_by = match (outcome, replaced_by.map(str::trim)) {
        (Outcome::Replaced, Some(by)) if !by.is_empty() => {
            Some(replacement(paths, &project, &record.id, by)?)
        }
        (Outcome::Replaced, _) => {
            return Err(ArcError::Refused(
                "a replaced brief names what replaced it: an arc or a brief".into(),
            ));
        }
        (_, Some(_)) => {
            return Err(ArcError::Refused(format!(
                "only a replaced brief names what replaced it, not one {}",
                outcome.as_str()
            )));
        }
        (_, None) => None,
    };
    let settlement = Settlement {
        outcome,
        replaced_by,
        at: now_iso8601(),
    };
    let stored = settlement.clone();
    let updated = update(&record.dir, move |r| {
        let same = r
            .settled
            .as_ref()
            .is_some_and(|s| s.outcome == stored.outcome && s.replaced_by == stored.replaced_by);
        if same {
            return false;
        }
        r.settled = Some(stored);
        true
    })?;
    let Some(updated) = updated else {
        return Ok(record);
    };
    log_line(
        paths,
        &project,
        WorkKind::BriefSettled,
        &updated.id,
        serde_json::json!({
            "path": updated.path,
            "title": updated.title,
            "outcome": settlement.outcome,
            "replaced_by": settlement.replaced_by,
        }),
        by,
    );
    Ok(updated)
}

/// What `text` names as having replaced brief `id`, as it is stored: a
/// brief's record as `brief:<id>`, else an arc's name as `arc:<name>`.
fn replacement(paths: &Paths, project: &Path, id: &str, text: &str) -> Result<String, ArcError> {
    let brief = if valid_id(text) {
        find_brief(paths, text).into_iter().next().map(|(_, r)| r)
    } else {
        resolve(paths, project, text)
    };
    if let Some(other) = brief {
        if other.id == id {
            return Err(ArcError::Refused(format!(
                "brief {id} cannot be replaced by itself"
            )));
        }
        return Ok(format!("brief:{}", other.id));
    }
    let name = text.strip_prefix("arc:").unwrap_or(text);
    crate::log::validate_arc_name(name).map_err(|e| {
        ArcError::Refused(format!(
            "{text} is neither a recorded brief nor an arc name: {e}"
        ))
    })?;
    Ok(format!("arc:{name}"))
}

/// How a brief stands: its outcome, and whether that was derived rather than
/// said.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Standing {
    pub outcome: Outcome,
    /// True when no settlement says it and the cycles do: a joined arc
    /// carried it and nothing holding it is still to land.
    pub derived: bool,
}

/// How `record` stands, read against `cycles`. A settlement is the user's
/// word and wins. Without one, a
/// brief some cycle entry holds reads done when at least one entry holding
/// it joined, every entry holding it is settled, and no piece it promised is
/// still a stub ([`crate::cycle::add_stubs`]), so a brief being run again
/// is open until the new run lands; any other brief reads open.
///
/// `cycles` are every cycle that may hold the brief, whichever checkout each
/// is in, beside its entries' states as [`crate::cycle::entry_states_with`]
/// reads them; [`crate::waits::OutsideReader::standing`] gathers them.
/// `spikes` are the brief's checkout's. A brief one of them was written up in
/// stands as that spike does: done when it is answered, wontfix when it was
/// given up.
pub(crate) fn standing<'a>(
    record: &BriefRecord,
    cycles: impl IntoIterator<
        Item = &'a (
            crate::cycle::CycleRecord,
            Vec<(u32, crate::cycle::EntryState)>,
        ),
    >,
    spikes: &[SpikeRecord],
) -> Standing {
    if let Some(s) = &record.settled {
        return Standing {
            outcome: s.outcome,
            derived: false,
        };
    }
    let mut joined = false;
    let mut unsettled = false;
    for (c, states) in cycles {
        for (e, &(_, state)) in c.entries.iter().zip(states) {
            // Work it promised that no brief carries yet is still a stub.
            if e.dropped.is_none() && e.stub.as_ref().is_some_and(|p| p.brief_id == record.id) {
                unsettled = true;
            }
            if e.brief_id != record.id {
                continue;
            }
            joined |= state == crate::cycle::EntryState::Joined;
            unsettled |= !state.is_settled();
        }
    }
    let spike = crate::spike_record::on_brief(spikes, &record.id);
    if spike.is_some_and(|s| s.dropped.is_some()) && !unsettled {
        return Standing {
            outcome: Outcome::Wontfix,
            derived: true,
        };
    }
    let landed = spike.map_or(joined, SpikeRecord::answered);
    let done = landed && !unsettled;
    Standing {
        outcome: if done { Outcome::Done } else { Outcome::Open },
        derived: done,
    }
}

/// How each of `records`, this checkout's, stands, in their order: one read
/// of the machine's cycles for all of them.
pub fn standings(paths: &Paths, repo: &Path, records: &[BriefRecord]) -> Vec<Standing> {
    let reader = crate::waits::OutsideReader::for_checkout(paths, repo);
    let spikes = crate::spike_record::spikes(paths, repo);
    records
        .iter()
        .map(|r| reader.standing(r, &spikes))
        .collect()
}

/// Every brief file in `dir` that no record of this checkout holds, as a path
/// relative to the project root (absolute when `dir` is outside it), sorted.
///
/// A brief file is a `.md` file directly in `dir`. One is held when its id
/// line names a record of this checkout, when a record's path is its path,
/// or when a record whose path is gone from disk was renamed to it, which
/// takes one walk of history for all of them. Read-only: nothing is minted
/// and no record is moved.
pub fn unrecorded(paths: &Paths, repo: &Path, dir: &Path) -> Vec<String> {
    let Ok(read) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut files: Vec<PathBuf> = read
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| p.is_file() && p.extension().is_some_and(|x| x == "md"))
        .collect();
    files.sort();
    let root = main_repo_root(repo);
    let records = briefs(paths, repo);
    let store = brief_root(paths, repo);
    let mut left: Vec<String> = Vec::new();
    for file in files {
        let Ok(rel) = relative_path(repo, &file.to_string_lossy()) else {
            continue;
        };
        let carried = fs::read_to_string(&file)
            .ok()
            .and_then(|t| id_line(&t).map(str::to_string));
        let held = carried.is_some_and(|id| store.join(&id).join(BRIEF_JSON).is_file())
            || records.iter().any(|r| r.path == rel)
            // A briefs directory in another checkout keeps its records there.
            || (Path::new(&rel).is_absolute() && resolve_anywhere(paths, repo, &rel).is_some());
        if !held {
            left.push(rel);
        }
    }
    if left.is_empty() {
        return left;
    }
    let gone: Vec<&BriefRecord> = records
        .iter()
        .filter(|r| !r.path.starts_with(".tug/") && !root.join(&r.path).exists())
        .collect();
    if gone.is_empty() {
        return left;
    }
    let since = gone
        .iter()
        .filter_map(|r| r.paths.last().map(|p| p.at.as_str()))
        .min();
    let froms: Vec<&str> = gone.iter().map(|r| r.path.as_str()).collect();
    let renamed: Vec<String> = follow_renames(&root, &froms, since)
        .into_iter()
        .flatten()
        .collect();
    left.retain(|rel| !renamed.contains(rel));
    left
}

/// Add commit `sha` as a version of every brief record whose path is among
/// `files`. Returns the ids that gained a version.
pub fn note_commit(
    paths: &Paths,
    repo: &Path,
    sha: &str,
    files: &[String],
    by: &By,
) -> Vec<String> {
    let files: Vec<&str> = files
        .iter()
        .map(|f| crate::cycle::normal_brief(f))
        .collect();
    let mut noted = Vec::new();
    let mut at: Option<String> = None;
    for record in briefs(paths, repo) {
        if !files.contains(&record.path.as_str()) || record.versions.iter().any(|v| v.sha == sha) {
            continue;
        }
        let when = at
            .get_or_insert_with(|| {
                commit_time(&main_repo_root(repo), sha).unwrap_or_else(now_iso8601)
            })
            .clone();
        let version = BriefVersion {
            sha: sha.to_string(),
            at: when,
        };
        match update(&record.dir, |r| {
            add_versions(r, std::slice::from_ref(&version))
        }) {
            Ok(Some(_)) => {
                log_line(
                    paths,
                    repo,
                    WorkKind::BriefCommitted,
                    &record.id,
                    serde_json::json!({ "sha": sha, "path": record.path }),
                    by,
                );
                noted.push(record.id);
            }
            Ok(None) => {}
            Err(e) => eprintln!("could not note commit {sha} on brief {}: {e}", record.id),
        }
    }
    noted
}

/// Add every commit that changed the brief's path, following renames, that
/// the record does not already hold. Returns how many were added and leaves
/// `record` as it now is.
pub fn refresh_versions(
    paths: &Paths,
    repo: &Path,
    record: &mut BriefRecord,
) -> Result<usize, ArcError> {
    let root = main_repo_root(repo);
    let Some(out) = git_text(
        &root,
        &[
            "log",
            "--follow",
            "--format=%H%x09%cd",
            UTC_DATE,
            "--",
            &record.path,
        ],
    ) else {
        return Ok(0);
    };
    let mut found: Vec<BriefVersion> = out
        .lines()
        .filter_map(|l| {
            let (sha, at) = l.split_once('\t')?;
            Some(BriefVersion {
                sha: sha.trim().to_string(),
                at: at.trim().to_string(),
            })
        })
        .collect();
    found.reverse();
    let fresh: Vec<BriefVersion> = found
        .into_iter()
        .filter(|v| !record.versions.iter().any(|h| h.sha == v.sha))
        .collect();
    if fresh.is_empty() {
        return Ok(0);
    }
    let before: Vec<String> = record.versions.iter().map(|v| v.sha.clone()).collect();
    let Some(updated) = update(&record.dir, |r| add_versions(r, &fresh))? else {
        return Ok(0);
    };
    let added: Vec<&BriefVersion> = updated
        .versions
        .iter()
        .filter(|v| !before.contains(&v.sha) && fresh.iter().any(|f| f.sha == v.sha))
        .collect();
    for v in &added {
        log_line(
            paths,
            repo,
            WorkKind::BriefCommitted,
            &updated.id,
            serde_json::json!({ "sha": v.sha, "path": updated.path }),
            &By::none(),
        );
    }
    let n = added.len();
    *record = updated;
    Ok(n)
}

/// Add each of `versions` the record does not hold, keeping them oldest
/// first. Returns whether any was added.
fn add_versions(record: &mut BriefRecord, versions: &[BriefVersion]) -> bool {
    let mut added = false;
    for v in versions {
        if !record.versions.iter().any(|h| h.sha == v.sha) {
            record.versions.push(v.clone());
            added = true;
        }
    }
    if added {
        record.versions.sort_by(|a, b| a.at.cmp(&b.at));
    }
    added
}

/// Every record of `id` under the data root, each with the project state dir
/// it was found in. An id merged into another record ([`merge`]) is found as
/// the record it went into.
pub fn find_brief(paths: &Paths, id: &str) -> Vec<(PathBuf, BriefRecord)> {
    record_store::find_in_projects(paths, "briefs", id, read_following)
}

/// Brief `id`, from this checkout's store when it is there, else from
/// whichever holds it.
pub(crate) fn brief_anywhere(paths: &Paths, repo: &Path, id: &str) -> Option<BriefRecord> {
    brief_here(paths, repo, id).or_else(|| find_brief(paths, id).into_iter().next().map(|(_, r)| r))
}

/// Brief `id` when this checkout's store holds it, following a merge.
pub fn brief_here(paths: &Paths, repo: &Path, id: &str) -> Option<BriefRecord> {
    valid_id(id)
        .then(|| read_following(&brief_root(paths, repo).join(id)))
        .flatten()
}

/// Every project's brief ids, listed once, for a reader that will find many
/// briefs ([`find_brief_in`]).
pub fn brief_ids(paths: &Paths) -> record_store::StoreIds {
    record_store::StoreIds::list(paths, "briefs")
}

/// [`find_brief`] over a listing from [`brief_ids`]: the same records, with
/// no probe of a project that holds no record of `id`.
pub fn find_brief_in(ids: &record_store::StoreIds, id: &str) -> Vec<(PathBuf, BriefRecord)> {
    ids.find(id, read_following)
}

/// This checkout's briefs, the most recently changed first.
pub fn briefs(paths: &Paths, repo: &Path) -> Vec<BriefRecord> {
    let mut all = records_in(&brief_root(paths, repo));
    all.sort_by(|a, b| b.updated().cmp(a.updated()));
    all
}

/// A brief record whose path lies under an arc worktree: made before a path
/// read inside a worktree was read as the path it has in its own tree, so it
/// names the brief by a path no later write will ever give it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct StrayBrief {
    pub id: String,
    /// The checkout whose store holds it, canonical ([L29]).
    pub project_dir: String,
    /// The path the record holds, under the worktree.
    pub path: String,
    /// The path it should have: the same path read in its own tree.
    pub real_path: String,
    /// The record in the same store that already holds `real_path`, when one
    /// does: the brief's real record, which this one duplicates.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub twin: Option<String>,
    /// The command that repairs it: a merge into the twin, or a rename to the
    /// real path when there is none.
    pub repair: String,
}

/// Every brief record on this machine whose path lies under an arc worktree,
/// ordered by checkout and then by id. Read-only.
pub fn stray_briefs(paths: &Paths) -> Vec<StrayBrief> {
    let projects = paths.base_data_dir.join("projects");
    let Ok(read) = fs::read_dir(&projects) else {
        return Vec::new();
    };
    let mut strays: Vec<StrayBrief> = read
        .filter_map(|e| e.ok())
        .flat_map(|e| strays_in(&records_in(&e.path().join("briefs"))))
        .collect();
    strays.sort_by(|a, b| {
        a.project_dir
            .cmp(&b.project_dir)
            .then_with(|| a.id.cmp(&b.id))
    });
    strays
}

/// The strays among this checkout's own records ([`stray_briefs`] for one
/// checkout). Read-only.
pub fn strays_of(paths: &Paths, repo: &Path) -> Vec<StrayBrief> {
    strays_in(&records_in(&brief_root(paths, repo)))
}

/// The strays among `records`, one store's records, each with its twin in
/// that store when one holds its real path.
fn strays_in(records: &[BriefRecord]) -> Vec<StrayBrief> {
    records
        .iter()
        .filter_map(|record| {
            let real = in_its_tree(&record.path);
            if real == record.path {
                return None;
            }
            let twin = records
                .iter()
                .find(|r| {
                    r.id != record.id && r.path == real && r.project_dir == record.project_dir
                })
                .map(|r| r.id.clone());
            let repair = match &twin {
                Some(keep) => format!("tugtool brief merge {} {keep}", record.id),
                None => format!("tugtool brief rename {} {real}", record.id),
            };
            Some(StrayBrief {
                id: record.id.clone(),
                project_dir: record.project_dir.clone(),
                path: record.path.clone(),
                real_path: real.to_string(),
                twin,
                repair,
            })
        })
        .collect()
}

/// What a merged record's directory holds in place of its `brief.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct MergedInto {
    /// The merged record's own id.
    id: String,
    /// The record it went into.
    into: String,
    /// When it was merged.
    at: String,
    /// The record as it was when it was merged, kept whole.
    #[serde(default)]
    record: serde_json::Value,
}

/// One link a merge moved from the stray to the kept record.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Relinked {
    /// The cycle that holds the link.
    pub cycle: String,
    /// The entry's number, for an entry.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub entry: Option<u32>,
    /// The sketch's letter, for a cycle sketch.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sketch: Option<String>,
    /// The arc's name, for a mark that keeps an arc taken off the queue off
    /// it when its list is stated again: the mark holds only for the brief
    /// it names, so a mark left naming the stray would hold for nothing.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub taken_off: Option<String>,
}

/// What [`merge`] did.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct MergeOutcome {
    pub stray: String,
    pub keep: String,
    /// The kept record's path.
    pub path: String,
    /// Every entry and cycle sketch now linking the kept record, each still
    /// on its own cycle.
    pub relinked: Vec<Relinked>,
    /// The sketches, paths and versions the kept record gained.
    pub sketches_added: Vec<String>,
    pub paths_added: Vec<String>,
    pub versions_added: Vec<String>,
}

/// Fold brief record `stray` into record `keep`: two records of one brief.
///
/// Every cycle entry and cycle sketch of the checkout that links `stray` is
/// relinked to `keep`, on the cycle it is on; nothing moves between cycles,
/// since which cycle a piece belongs on is not a merge's call. `keep` gains
/// the sketches, paths and versions it lacks. `stray` is then retired, not
/// deleted: its directory holds a `merged.json` naming `keep` and carrying
/// the record as it was, so [`find_brief`] still answers its id, with `keep`.
///
/// Refused unless both records are in one checkout's store and `stray`'s path
/// read in its own tree is `keep`'s path, unless `force`. A `stray` already
/// merged into `keep` is relinked again and nothing else, so a merge cut
/// short is finished by running it again.
///
/// Locks are taken in the record order: the checkout's placement lock for the
/// whole merge, so no placement decides from a half-relinked state; the
/// brief store's and then each record's while the records change; then each
/// cycle's in turn, with no brief lock held.
pub fn merge(
    paths: &Paths,
    stray: &str,
    keep: &str,
    force: bool,
    by: &By,
) -> Result<MergeOutcome, ArcError> {
    for id in [stray, keep] {
        if !valid_id(id) {
            return Err(ArcError::Refused(format!(
                "{id} is not a brief id: eight lowercase hex characters"
            )));
        }
    }
    if stray == keep {
        return Err(ArcError::Refused(format!(
            "{stray} and {keep} are one record"
        )));
    }
    let kept = one_record(paths, keep)?;
    if kept.id != keep {
        return Err(ArcError::Refused(format!(
            "brief {keep} was itself merged into {}: merge into that",
            kept.id
        )));
    }
    let store = kept
        .dir
        .parent()
        .map(Path::to_path_buf)
        .ok_or_else(|| ArcError::Refused(format!("brief {keep} has no store")))?;
    let repo = PathBuf::from(&kept.project_dir);

    let _placement = crate::cycle::hold_placement(paths, &repo)?;

    let held = hold(&store, STORE_LOCK, LockMode::Wait)?;
    let stray_dir = store.join(stray);
    let folded = match read_record(&stray_dir) {
        Some(record) => {
            refuse_unless_twins(&record, &kept, force)?;
            Some(fold(&stray_dir, record, &kept.dir)?)
        }
        None => match merged_into(&stray_dir) {
            Some(m) if m.into == keep => None,
            Some(m) => {
                return Err(ArcError::Refused(format!(
                    "brief {stray} was already merged into {}",
                    m.into
                )));
            }
            None => {
                let elsewhere = !find_brief(paths, stray).is_empty();
                return Err(ArcError::Refused(if elsewhere {
                    format!("brief {stray} is not in the same checkout as brief {keep}")
                } else {
                    format!("no brief record {stray} on this machine")
                }));
            }
        },
    };
    drop(held);

    let relinked = relink_cycles(paths, &repo, stray, &kept)?;
    let Folded {
        sketches: sketches_added,
        paths: paths_added,
        versions: versions_added,
    } = folded.unwrap_or_default();
    log_line(
        paths,
        &repo,
        WorkKind::BriefRecorded,
        keep,
        serde_json::json!({
            "path": kept.path,
            "merged_from": stray,
            "title": kept.title,
            "relinked": relinked,
        }),
        by,
    );
    Ok(MergeOutcome {
        stray: stray.to_string(),
        keep: keep.to_string(),
        path: kept.path,
        relinked,
        sketches_added,
        paths_added,
        versions_added,
    })
}

/// The one record of `id` on this machine; refused when there is none or
/// more than one.
fn one_record(paths: &Paths, id: &str) -> Result<BriefRecord, ArcError> {
    let mut found = find_brief(paths, id);
    match found.len() {
        0 => Err(ArcError::Refused(format!(
            "no brief record {id} on this machine"
        ))),
        1 => Ok(found.remove(0).1),
        _ => Err(ArcError::Refused(format!(
            "brief {id} is in more than one checkout"
        ))),
    }
}

/// Refused unless `stray` and `kept` are one brief's two records: one
/// checkout's, and `stray`'s path read in its own tree is `kept`'s. `force`
/// waives the second, never the first.
fn refuse_unless_twins(
    stray: &BriefRecord,
    kept: &BriefRecord,
    force: bool,
) -> Result<(), ArcError> {
    if stray.project_dir != kept.project_dir {
        return Err(ArcError::Refused(format!(
            "brief {} is in {} and brief {} in {}: a merge is within one checkout",
            stray.id, stray.project_dir, kept.id, kept.project_dir
        )));
    }
    if !force && in_its_tree(&stray.path) != kept.path {
        return Err(ArcError::Refused(format!(
            "brief {} is {} and brief {} is {}: not one brief's two records (--force merges them anyway)",
            stray.id, stray.path, kept.id, kept.path
        )));
    }
    Ok(())
}

/// What [`fold`] added to the kept record: sketch ids, paths and version shas.
#[derive(Debug, Default)]
struct Folded {
    sketches: Vec<String>,
    paths: Vec<String>,
    versions: Vec<String>,
}

/// Add what `stray` holds and the record in `kept_dir` lacks, then retire
/// `stray` in its directory. Returns the sketches, paths and versions added.
/// The caller holds the store's lock.
fn fold(stray_dir: &Path, stray: BriefRecord, kept_dir: &Path) -> Result<Folded, ArcError> {
    let mut added = Folded::default();
    update(kept_dir, |r| {
        let mut changed = false;
        for s in &stray.sketches {
            if !r.sketches.contains(s) {
                r.sketches.push(s.clone());
                added.sketches.push(s.clone());
            }
        }
        let current = r.paths.pop();
        for p in &stray.paths {
            let held = r
                .paths
                .iter()
                .chain(current.as_ref())
                .any(|h| h.path == p.path);
            if !held {
                r.paths.push(p.clone());
                added.paths.push(p.path.clone());
            }
        }
        r.paths.sort_by(|a, b| a.at.cmp(&b.at));
        r.paths.extend(current);
        added.versions = stray
            .versions
            .iter()
            .filter(|v| !r.versions.iter().any(|h| h.sha == v.sha))
            .map(|v| v.sha.clone())
            .collect();
        add_versions(r, &stray.versions);
        if r.written_by.is_none() && stray.written_by.is_some() {
            r.written_by = stray.written_by.clone();
            changed = true;
        }
        changed
            || !(added.sketches.is_empty() && added.paths.is_empty() && added.versions.is_empty())
    })?;
    let _held = hold(stray_dir, BRIEF_LOCK, LockMode::Wait)?;
    let original = fs::read_to_string(stray_dir.join(BRIEF_JSON))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or(serde_json::Value::Null);
    let merged = MergedInto {
        id: stray.id.clone(),
        into: kept_dir
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
        at: now_iso8601(),
        record: original,
    };
    let json = serde_json::to_string_pretty(&merged)
        .map_err(|e| ArcError::Refused(format!("could not serialize {MERGED_JSON}: {e}")))?;
    write_atomically(
        &stray_dir.join(MERGED_JSON),
        (json + "\n").as_bytes(),
        "merged brief",
    )?;
    let record_file = stray_dir.join(BRIEF_JSON);
    fs::remove_file(&record_file)
        .map_err(|e| ArcError::io("could not retire the merged record", &record_file, e))?;
    Ok(added)
}

/// What [`rename`] did.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RenameOutcome {
    pub id: String,
    /// The path the record held.
    pub from: String,
    /// The path it holds now.
    pub path: String,
    /// The entries and cycle sketches whose path cache now reads `path`;
    /// each still links the same id on the same cycle.
    pub relinked: Vec<Relinked>,
}

/// Give brief record `id` the path `to`, keeping its id, its versions, its
/// sketches and every cycle link: the repair for a record made under an arc
/// worktree's path when no other record holds the path it should have.
///
/// `to` is appended to the record's paths as its current one, and every
/// entry and cycle sketch of the checkout linking `id` has its path cache
/// refreshed in place. Refused when another record of the checkout already
/// holds `to` (that pair is [`merge`]'s), and, unless `force`, when `to` is
/// not the record's path read in its own tree.
///
/// Locks: the checkout's placement lock for the whole rename, the brief
/// store's and then the record's while the record changes, then each
/// cycle's in turn.
pub fn rename(
    paths: &Paths,
    id: &str,
    to: &str,
    force: bool,
    by: &By,
) -> Result<RenameOutcome, ArcError> {
    if !valid_id(id) {
        return Err(ArcError::Refused(format!(
            "{id} is not a brief id: eight lowercase hex characters"
        )));
    }
    let to = crate::cycle::normal_brief(to).to_string();
    if to.is_empty() {
        return Err(ArcError::Refused("no path was given".into()));
    }
    let found = one_record(paths, id)?;
    if found.id != id {
        return Err(ArcError::Refused(format!(
            "brief {id} was merged into {}: rename that",
            found.id
        )));
    }
    let store = found
        .dir
        .parent()
        .map(Path::to_path_buf)
        .ok_or_else(|| ArcError::Refused(format!("brief {id} has no store")))?;
    let repo = PathBuf::from(&found.project_dir);

    let _placement = crate::cycle::hold_placement(paths, &repo)?;
    let held = hold(&store, STORE_LOCK, LockMode::Wait)?;
    let records = records_in(&store);
    let Some(current) = records.iter().find(|r| r.id == id) else {
        return Err(ArcError::Refused(format!(
            "no brief record {id} on this machine"
        )));
    };
    let from = current.path.clone();
    if let Some(holder) = records.iter().find(|r| r.id != id && r.path == to) {
        return Err(ArcError::Refused(format!(
            "brief {} already holds {to}: merge with `tugtool brief merge {id} {}`",
            holder.id, holder.id
        )));
    }
    if from == to {
        drop(held);
        let relinked = relink_cycles(paths, &repo, id, current)?;
        return Ok(RenameOutcome {
            id: id.to_string(),
            from,
            path: to,
            relinked,
        });
    }
    if !force && in_its_tree(&from) != to {
        return Err(ArcError::Refused(format!(
            "brief {id} is {from}, which read in its own tree is {}, not {to} (--force renames it anyway)",
            in_its_tree(&from)
        )));
    }
    let renamed = update(&current.dir, |r| {
        r.path = to.clone();
        r.paths.push(BriefPath {
            path: to.clone(),
            at: now_iso8601(),
        });
        true
    })?
    .ok_or_else(|| ArcError::Refused(format!("no brief record {id} on this machine")))?;
    drop(held);

    let relinked = relink_cycles(paths, &repo, id, &renamed)?;
    log_line(
        paths,
        &repo,
        WorkKind::BriefRecorded,
        id,
        serde_json::json!({ "path": to, "moved_from": from, "title": renamed.title }),
        by,
    );
    Ok(RenameOutcome {
        id: id.to_string(),
        from,
        path: to,
        relinked,
    })
}

/// Relink every entry, cycle sketch and spike that links brief `stray` to
/// `kept`, each record under its own lock, none moved: `repo`'s, and those of
/// every other checkout whose cycles hold the brief.
fn relink_cycles(
    paths: &Paths,
    repo: &Path,
    stray: &str,
    kept: &BriefRecord,
) -> Result<Vec<Relinked>, ArcError> {
    let here = project_dir_of(repo);
    let elsewhere: Vec<_> = crate::cycle::all_cycles(paths)
        .into_iter()
        .filter(|c| c.project_dir != here)
        .collect();
    let mut stores: Vec<PathBuf> = vec![repo.to_path_buf()];
    for c in &elsewhere {
        let project = PathBuf::from(&c.project_dir);
        if !stores.contains(&project) {
            stores.push(project);
        }
    }
    for spike in stores
        .iter()
        .flat_map(|project| crate::spike_record::spikes(paths, project))
    {
        if spike.brief_id.as_deref() == Some(stray) {
            let kept_path = kept.path_from(&spike.project_dir);
            crate::spike_record::change_spike(paths, &spike.id, |s, _| {
                let (id, path) = (Some(kept.id.clone()), Some(kept_path));
                let changed = s.brief_id != id || s.brief != path;
                (s.brief_id, s.brief) = (id, path);
                Ok(changed)
            })?;
        }
    }
    let mut relinked = Vec::new();
    let all = crate::cycle::cycles(paths, repo)
        .into_iter()
        .chain(elsewhere);
    for found in all {
        let project = PathBuf::from(&found.project_dir);
        let repo = project.as_path();
        let kept_path = kept.path_from(&found.project_dir);
        let stale_entry = |e: &crate::cycle::CycleEntry| {
            e.brief_id == stray && (e.brief_id != kept.id || e.brief != kept.path)
        };
        let stale_sketch = |s: &crate::cycle::CycleSketch| {
            s.brief_id.as_deref() == Some(stray)
                && (stray != kept.id || s.brief.as_deref() != Some(kept_path.as_str()))
        };
        // A taken-off mark carries the id alone, so only a merge moves it.
        let stale_mark =
            |t: &crate::keeper::TakenOff| stray != kept.id && t.brief_id.as_deref() == Some(stray);
        let links = found.entries.iter().any(stale_entry)
            || found.sketches.iter().any(stale_sketch)
            || found.taken_off.iter().any(stale_mark);
        if !links {
            continue;
        }
        let Some(_held) = crate::cycle::hold_cycle(paths, repo, &found.id)? else {
            continue;
        };
        let mut record = crate::cycle::load(paths, repo, &found.id)?;
        let mut changed = false;
        for e in record.entries.iter_mut().filter(|e| stale_entry(e)) {
            e.brief_id = kept.id.clone();
            e.brief = kept.path.clone();
            changed = true;
            relinked.push(Relinked {
                cycle: record.id.clone(),
                entry: Some(e.n),
                sketch: None,
                taken_off: None,
            });
        }
        for s in record.sketches.iter_mut().filter(|s| stale_sketch(s)) {
            s.brief_id = Some(kept.id.clone());
            s.brief = Some(kept_path.clone());
            changed = true;
            relinked.push(Relinked {
                cycle: record.id.clone(),
                entry: None,
                sketch: Some(s.letter.clone()),
                taken_off: None,
            });
        }
        for t in record.taken_off.iter_mut().filter(|t| stale_mark(t)) {
            t.brief_id = Some(kept.id.clone());
            changed = true;
            relinked.push(Relinked {
                cycle: record.id.clone(),
                entry: None,
                sketch: None,
                taken_off: Some(t.arc_name.clone()),
            });
        }
        // The kept brief may already have carried the same mark.
        let mut seen = std::collections::BTreeSet::new();
        record
            .taken_off
            .retain(|t| seen.insert((t.arc_name.clone(), t.session.clone(), t.brief_id.clone())));
        if changed {
            crate::cycle::save(&mut record)?;
        }
    }
    Ok(relinked)
}

/// Change the record in `dir` under its lock: re-read it, let `change` say
/// whether it changed anything, and write it when it did. `Ok(None)` when it
/// did not, or when no record is there.
fn update(
    dir: &Path,
    change: impl FnOnce(&mut BriefRecord) -> bool,
) -> Result<Option<BriefRecord>, ArcError> {
    if !dir.is_dir() {
        return Ok(None);
    }
    let _held = hold(dir, BRIEF_LOCK, LockMode::Wait)?;
    let Some(mut record) = read_record(dir) else {
        return Ok(None);
    };
    if !change(&mut record) {
        return Ok(None);
    }
    write_record(&record)?;
    Ok(Some(record))
}

/// Append a work-log line about brief `id`, saying so on stderr rather than
/// failing when it cannot: the record is the decision, the line is evidence.
fn log_line(
    paths: &Paths,
    repo: &Path,
    kind: WorkKind,
    id: &str,
    detail: serde_json::Value,
    by: &By,
) {
    let object = WorkObject::Brief {
        brief: id.to_string(),
    };
    if let Err(e) = work_log::append(paths, repo, kind, object, detail, by) {
        eprintln!("could not append {} to the work log: {e}", kind.as_str());
    }
}

/// The date format every version is written in: UTC, so versions compare
/// with each other and with the record's own times as strings.
const UTC_DATE: &str = "--date=format-local:%Y-%m-%dT%H:%M:%SZ";

/// When commit `sha` was made, in UTC.
fn commit_time(root: &Path, sha: &str) -> Option<String> {
    let out = git_text(root, &["show", "-s", "--format=%cd", UTC_DATE, sha])?;
    let at = out.trim();
    (!at.is_empty()).then(|| at.to_string())
}

/// What git printed for `args` in `root`, or `None` when it failed or when
/// the host-tools gate finds no git safe to run: on a Mac with no developer
/// directory, `/usr/bin/git` is Apple's shim, and running it raises a modal.
fn git_text(root: &Path, args: &[&str]) -> Option<String> {
    tugcore::host_tools::cached_probe().git_version.as_ref()?;
    let out = tugcore::git_command()
        .args(["-c", "core.quotePath=false"])
        .args(args)
        .current_dir(root)
        .env("TZ", "UTC")
        .output()
        .ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// A fresh id no checkout's store under the data root already holds.
fn mint_id(paths: &Paths) -> String {
    record_store::mint_id(|id| !find_brief(paths, id).is_empty())
}

fn read_record(dir: &Path) -> Option<BriefRecord> {
    let text = fs::read_to_string(dir.join(BRIEF_JSON)).ok()?;
    let mut record: BriefRecord = serde_json::from_str(&text).ok()?;
    record.dir = dir.to_path_buf();
    record.project_dir = canonical_dir(Path::new(&record.project_dir));
    Some(record)
}

/// The record in `dir`, or, when its id was merged into another, the record
/// it went into, in the same store. A chain is followed a few links deep and
/// no further, so a loop written by hand ends.
fn read_following(dir: &Path) -> Option<BriefRecord> {
    let mut at = dir.to_path_buf();
    for _ in 0..8 {
        if let Some(record) = read_record(&at) {
            return Some(record);
        }
        let into = merged_into(&at)?;
        at = at.parent()?.join(into.into);
    }
    None
}

/// What `<dir>/merged.json` says, when the record in `dir` was merged.
fn merged_into(dir: &Path) -> Option<MergedInto> {
    let text = fs::read_to_string(dir.join(MERGED_JSON)).ok()?;
    let merged: MergedInto = serde_json::from_str(&text).ok()?;
    valid_id(&merged.into).then_some(merged)
}

fn write_record(record: &BriefRecord) -> Result<(), ArcError> {
    refuse_newer("brief", &record.id, record.version)?;
    fs::create_dir_all(&record.dir)
        .map_err(|e| ArcError::io("could not create the brief record", &record.dir, e))?;
    let json = serde_json::to_string_pretty(record)
        .map_err(|e| ArcError::Refused(format!("could not serialize {BRIEF_JSON}: {e}")))?;
    write_atomically(
        &record.dir.join(BRIEF_JSON),
        (json + "\n").as_bytes(),
        "brief record",
    )
}

fn records_in(root: &Path) -> Vec<BriefRecord> {
    record_store::records_in(root, read_record)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ops::test_support::{commit_all, git, init_git_repo};
    use std::cell::Cell;
    use tempfile::TempDir;

    thread_local! {
        /// How many rename walks this thread has run.
        pub(super) static RENAME_WALKS: Cell<usize> = const { Cell::new(0) };
    }

    fn walks() -> usize {
        RENAME_WALKS.with(Cell::get)
    }

    /// A repository with its state dir beside it, not inside it.
    fn scratch_repo() -> (TempDir, PathBuf, Paths) {
        let temp = TempDir::new().unwrap();
        let repo = temp.path().join("repo");
        init_git_repo(&repo);
        let paths = Paths::under(&temp.path().join("state"));
        (temp, repo, paths)
    }

    fn brief_by_hand(dir: &Path, version: Option<u32>) {
        fs::create_dir_all(dir).unwrap();
        let mut record = serde_json::json!({
            "id": "0000abcd",
            "created": "2026-11-01T00:00:00Z",
            "project_dir": "/tmp/repo",
            "path": "briefs/x.md",
            "later_field": ["kept"],
        });
        if let Some(v) = version {
            record["version"] = v.into();
        }
        fs::write(dir.join(BRIEF_JSON), record.to_string()).unwrap();
    }

    #[test]
    fn a_brief_record_keeps_the_fields_this_binary_does_not_know() {
        let temp = TempDir::new().unwrap();
        let dir = temp.path().join("0000abcd");
        brief_by_hand(&dir, None);
        let mut record = read_record(&dir).unwrap();
        assert_eq!(record.version, 1, "a record with no version is version 1");
        record.title = Some("X".into());
        write_record(&record).unwrap();
        let after: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join(BRIEF_JSON)).unwrap()).unwrap();
        assert_eq!(after["title"], "X");
        assert_eq!(after["version"], 1);
        assert_eq!(after["later_field"], serde_json::json!(["kept"]));
    }

    #[test]
    fn a_newer_brief_record_is_read_and_never_saved() {
        let temp = TempDir::new().unwrap();
        let dir = temp.path().join("0000abcd");
        brief_by_hand(&dir, Some(crate::record_version::RECORD_VERSION + 1));
        let before = fs::read(dir.join(BRIEF_JSON)).unwrap();
        let record = read_record(&dir).unwrap();
        assert_eq!(record.version, crate::record_version::RECORD_VERSION + 1);
        let err = write_record(&record).unwrap_err();
        assert!(err.to_string().contains("too old"), "{err}");
        assert_eq!(fs::read(dir.join(BRIEF_JSON)).unwrap(), before);
    }

    fn write(repo: &Path, rel: &str, text: &str) {
        let file = repo.join(rel);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, text).unwrap();
    }

    fn public(session: &str) -> By {
        By {
            session: Some(session.into()),
            turn: Some(3),
            privacy: Privacy::Public,
            segments: Vec::new(),
        }
    }

    fn work_lines(paths: &Paths, repo: &Path) -> Vec<work_log::WorkLine> {
        work_log::read_lines(
            &fs::read_to_string(work_log::work_log_path(paths, repo)).unwrap_or_default(),
        )
    }

    const BODY: &str = "# The archive brief\n\nWhat was found.\n";

    #[test]
    fn record_mints_writes_the_id_line_once_and_keeps_the_id() {
        let (_t, repo, paths) = scratch_repo();
        write(&repo, "briefs/a-brief.md", BODY);
        let first = record(&paths, &repo, "briefs/a-brief.md", &[], &public("s1")).unwrap();
        assert!(first.minted && first.id_line_written);
        let text = fs::read_to_string(repo.join("briefs/a-brief.md")).unwrap();
        assert_eq!(text, format!("<!-- tug-brief: {} -->\n{BODY}", first.id));
        assert_eq!(id_line(&text), Some(first.id.as_str()));

        let again = record(&paths, &repo, "./briefs/a-brief.md", &[], &public("s1")).unwrap();
        assert_eq!(again.id, first.id);
        assert!(!again.minted && !again.id_line_written);
        assert_eq!(
            fs::read_to_string(repo.join("briefs/a-brief.md")).unwrap(),
            text
        );

        let found = find_brief(&paths, &first.id);
        assert_eq!(found.len(), 1);
        let r = &found[0].1;
        assert_eq!(r.title.as_deref(), Some("The archive brief"));
        assert_eq!(r.written_by.as_deref(), Some("s1"));
        assert_eq!(r.path, "briefs/a-brief.md");
    }

    #[test]
    fn a_brief_whose_id_line_was_edited_away_is_found_by_path() {
        let (_t, repo, paths) = scratch_repo();
        write(&repo, "briefs/a-brief.md", BODY);
        let first = record(&paths, &repo, "briefs/a-brief.md", &[], &By::none()).unwrap();
        write(&repo, "briefs/a-brief.md", BODY);
        assert_eq!(
            resolve(&paths, &repo, "briefs/a-brief.md").unwrap().id,
            first.id
        );
    }

    #[test]
    fn a_renamed_brief_that_lost_its_id_line_is_found_through_git() {
        let (_t, repo, paths) = scratch_repo();
        let body = "# Renamed brief\n\nA long enough body that git sees a rename.\n\
                    One line.\nTwo lines.\nThree lines.\nFour lines.\nFive lines.\n";
        write(&repo, "briefs/old-brief.md", body);
        let first = record(&paths, &repo, "briefs/old-brief.md", &[], &By::none()).unwrap();
        commit_all(&repo, "Add the brief");

        git(&repo, &["mv", "briefs/old-brief.md", "briefs/new-brief.md"]);
        write(&repo, "briefs/new-brief.md", &format!("{body}Six lines.\n"));
        commit_all(&repo, "Rename the brief and drop its id line");
        assert!(id_line(&fs::read_to_string(repo.join("briefs/new-brief.md")).unwrap()).is_none());

        let found = resolve(&paths, &repo, "briefs/new-brief.md").expect("found by rename");
        assert_eq!(found.id, first.id);
        assert_eq!(found.path, "briefs/new-brief.md");
        let all: Vec<&str> = found.paths.iter().map(|p| p.path.as_str()).collect();
        assert_eq!(all, ["briefs/old-brief.md", "briefs/new-brief.md"]);
    }

    #[test]
    fn ensure_never_touches_the_file_and_record_refuses_a_missing_one() {
        let (_t, repo, paths) = scratch_repo();
        write(&repo, "briefs/a-brief.md", BODY);
        let file = repo.join("briefs/a-brief.md");
        let before = fs::metadata(&file).unwrap().modified().unwrap();
        let out = ensure(&paths, &repo, "briefs/a-brief.md", &By::none()).unwrap();
        assert!(out.minted && !out.id_line_written);
        assert_eq!(fs::read_to_string(&file).unwrap(), BODY);
        assert_eq!(fs::metadata(&file).unwrap().modified().unwrap(), before);

        let gone = ensure(&paths, &repo, "briefs/gone-brief.md", &By::none()).unwrap();
        assert!(gone.minted);
        assert_eq!(
            resolve(&paths, &repo, "briefs/gone-brief.md").unwrap().id,
            gone.id
        );
        let refused = record(&paths, &repo, "briefs/gone-brief.md", &[], &By::none());
        assert!(matches!(refused, Err(ArcError::Refused(m)) if m.contains("no brief at")));
    }

    #[test]
    fn a_miss_walks_the_history_once_and_never_for_an_arcs_own_brief() {
        let (_t, repo, paths) = scratch_repo();
        for rel in ["briefs/one.md", "briefs/two.md", ".tug/arcs/x/brief.md"] {
            ensure(&paths, &repo, rel, &By::none()).unwrap();
        }
        write(&repo, "briefs/fresh.md", BODY);
        let before = walks();
        assert!(resolve(&paths, &repo, "briefs/fresh.md").is_none());
        assert_eq!(walks() - before, 1, "one walk for both gone records");

        let only_tug = {
            let (_t2, repo2, paths2) = scratch_repo();
            ensure(&paths2, &repo2, ".tug/arcs/x/brief.md", &By::none()).unwrap();
            write(&repo2, "briefs/fresh.md", BODY);
            let before = walks();
            assert!(resolve(&paths2, &repo2, "briefs/fresh.md").is_none());
            walks() - before
        };
        assert_eq!(only_tug, 0, "an arc's own brief is never a candidate");
    }

    #[test]
    fn a_rename_onto_another_records_id_line_is_not_followed() {
        let (_t, repo, paths) = scratch_repo();
        let body = "# Brief\n\nLine one.\nLine two.\nLine three.\nLine four.\nLine five.\n";
        write(&repo, "briefs/old.md", body);
        let old = ensure(&paths, &repo, "briefs/old.md", &By::none()).unwrap();
        commit_all(&repo, "Add the brief");
        let other = ensure(&paths, &repo, "briefs/elsewhere.md", &By::none()).unwrap();

        git(&repo, &["mv", "briefs/old.md", "briefs/new.md"]);
        write(
            &repo,
            "briefs/new.md",
            &format!("<!-- tug-brief: {} -->\n{body}", "0badc0de"),
        );
        commit_all(&repo, "Rename onto a foreign id line");
        assert_ne!(old.id, "0badc0de");
        assert!(resolve(&paths, &repo, "briefs/new.md").is_none());
        assert_eq!(
            resolve(&paths, &repo, "briefs/elsewhere.md").unwrap().id,
            other.id
        );
    }

    #[test]
    fn note_commit_adds_one_version_and_refresh_adds_no_second() {
        let (_t, repo, paths) = scratch_repo();
        write(&repo, "briefs/a-brief.md", BODY);
        write(&repo, "src/other.rs", "fn main() {}\n");
        let out = record(&paths, &repo, "briefs/a-brief.md", &[], &By::none()).unwrap();
        commit_all(&repo, "Add the brief");
        let sha = git(&repo, &["rev-parse", "HEAD"]).trim().to_string();

        let files = vec!["briefs/a-brief.md".to_string(), "src/other.rs".to_string()];
        assert_eq!(
            note_commit(&paths, &repo, &sha, &files, &public("s9")),
            vec![out.id.clone()]
        );
        assert!(note_commit(&paths, &repo, &sha, &files, &public("s9")).is_empty());

        let mut record = find_brief(&paths, &out.id).remove(0).1;
        assert_eq!(record.versions.len(), 1);
        assert_eq!(refresh_versions(&paths, &repo, &mut record).unwrap(), 0);
        assert_eq!(record.versions.len(), 1);

        let committed = work_lines(&paths, &repo)
            .into_iter()
            .filter(|l| l.kind == WorkKind::BriefCommitted)
            .count();
        assert_eq!(committed, 1);
        assert_eq!(
            briefs(&paths, &repo).len(),
            1,
            "no record for the other file"
        );
    }

    #[test]
    fn refresh_reads_the_commits_a_terminal_made() {
        let (_t, repo, paths) = scratch_repo();
        write(&repo, "briefs/a-brief.md", BODY);
        let out = record(&paths, &repo, "briefs/a-brief.md", &[], &By::none()).unwrap();
        commit_all(&repo, "Add the brief");
        let text = fs::read_to_string(repo.join("briefs/a-brief.md")).unwrap();
        write(&repo, "briefs/a-brief.md", &format!("{text}More.\n"));
        commit_all(&repo, "Edit the brief");

        let mut record = find_brief(&paths, &out.id).remove(0).1;
        assert_eq!(refresh_versions(&paths, &repo, &mut record).unwrap(), 2);
        assert_eq!(record.versions.len(), 2);
        assert!(record.versions[0].at <= record.versions[1].at);
        let head = git(&repo, &["rev-parse", "HEAD"]).trim().to_string();
        assert_eq!(record.versions[1].sha, head, "oldest first");
    }

    #[test]
    fn writers_at_once_end_with_one_record() {
        let (_t, repo, paths) = scratch_repo();
        write(&repo, "briefs/a-brief.md", BODY);
        std::thread::scope(|scope| {
            for _ in 0..8 {
                let (paths, repo) = (&paths, &repo);
                scope.spawn(move || {
                    record(paths, repo, "briefs/a-brief.md", &[], &By::none()).unwrap();
                });
            }
        });
        let all = briefs(&paths, &repo);
        assert_eq!(all.len(), 1, "one record for one path");
        let text = fs::read_to_string(repo.join("briefs/a-brief.md")).unwrap();
        assert_eq!(text, format!("<!-- tug-brief: {} -->\n{BODY}", all[0].id));
    }

    #[test]
    fn a_private_session_is_named_on_the_line_and_nowhere_else() {
        let (_t, repo, paths) = scratch_repo();
        write(&repo, "briefs/a-brief.md", BODY);
        let by = By {
            session: Some("secret-session".into()),
            turn: Some(2),
            privacy: Privacy::Private,
            segments: Vec::new(),
        };
        let out = record(&paths, &repo, "briefs/a-brief.md", &[], &by).unwrap();
        assert_eq!(find_brief(&paths, &out.id)[0].1.written_by, None);
        let line = work_lines(&paths, &repo).remove(0);
        assert_eq!(line.kind, WorkKind::BriefRecorded);
        assert_eq!(line.session.as_deref(), Some("secret-session"));

        // A session whose privacy nobody answered for is kept off the
        // record the same way.
        write(&repo, "briefs/b-brief.md", BODY);
        let unknown = By {
            privacy: Privacy::Unknown,
            ..by
        };
        let out = record(&paths, &repo, "briefs/b-brief.md", &[], &unknown).unwrap();
        assert_eq!(find_brief(&paths, &out.id)[0].1.written_by, None);
    }

    #[test]
    fn sketches_merge_and_a_carried_unknown_id_is_adopted() {
        let (_t, repo, paths) = scratch_repo();
        write(
            &repo,
            "briefs/a-brief.md",
            &format!("<!-- tug-brief:  1234abcd -->\n{BODY}"),
        );
        let one = vec!["aaaaaaaa".to_string()];
        let out = record(&paths, &repo, "briefs/a-brief.md", &one, &By::none()).unwrap();
        assert_eq!(out.id, "1234abcd");
        assert!(!out.id_line_written, "an existing id line is left as it is");
        let two = vec!["aaaaaaaa".to_string(), "bbbbbbbb".to_string()];
        record(&paths, &repo, "briefs/a-brief.md", &two, &By::none()).unwrap();
        assert_eq!(find_brief(&paths, "1234abcd")[0].1.sketches, two);
    }

    #[test]
    fn the_id_line_is_only_ever_the_first_line() {
        assert_eq!(
            id_line("<!-- tug-brief: 0f3c1e5a -->\n# T\n"),
            Some("0f3c1e5a")
        );
        assert_eq!(id_line("\n  <!--tug-brief:0f3c1e5a-->\n"), Some("0f3c1e5a"));
        assert_eq!(id_line("# T\n<!-- tug-brief: 0f3c1e5a -->\n"), None);
        assert_eq!(id_line("<!-- tug-brief: 0F3C1E5A -->\n"), None);
        assert_eq!(id_line("<!-- tug-sketch: 0f3c1e5a -->\n"), None);
    }

    #[test]
    fn an_absolute_path_inside_the_checkout_is_made_relative_and_one_outside_is_kept() {
        let (_t, repo, paths) = scratch_repo();
        write(&repo, "briefs/a-brief.md", BODY);
        let abs = repo.join("briefs/a-brief.md");
        let out = ensure(&paths, &repo, &abs.to_string_lossy(), &By::none()).unwrap();
        assert_eq!(out.path, "briefs/a-brief.md");
        // A climb that comes back inside is inside.
        let back = ensure(&paths, &repo, "briefs/../briefs/a-brief.md", &By::none()).unwrap();
        assert_eq!(back.id, out.id);
        // A path outside the checkout is kept absolute; the root is no brief.
        let out = ensure(&paths, &repo, "/elsewhere/brief.md", &By::none()).unwrap();
        assert_eq!(out.path, "/elsewhere/brief.md");
        assert!(ensure(&paths, &repo, &repo.to_string_lossy(), &By::none()).is_err());
    }

    #[test]
    fn a_copy_beside_its_original_gets_a_record_and_an_id_line_of_its_own() {
        let (_t, repo, paths) = scratch_repo();
        write(&repo, "briefs/a-brief.md", BODY);
        let original = record(&paths, &repo, "briefs/a-brief.md", &[], &By::none()).unwrap();
        let text = fs::read_to_string(repo.join("briefs/a-brief.md")).unwrap();
        write(&repo, "briefs/b-brief.md", &text);

        let copy = ensure(&paths, &repo, "briefs/b-brief.md", &By::none()).unwrap();
        assert!(copy.minted);
        assert_ne!(copy.id, original.id);
        assert_eq!(copy.moved_from, None);
        let kept = resolve(&paths, &repo, "briefs/a-brief.md").unwrap();
        assert_eq!(
            (kept.id.as_str(), kept.path.as_str()),
            (original.id.as_str(), "briefs/a-brief.md")
        );
        assert_eq!(
            resolve(&paths, &repo, "briefs/b-brief.md").unwrap().id,
            copy.id
        );

        // Recorded, the copy's id line becomes its own, and the rest stays.
        let recorded = record(&paths, &repo, "briefs/b-brief.md", &[], &By::none()).unwrap();
        assert_eq!(recorded.id, copy.id);
        assert!(recorded.id_line_written);
        let after = fs::read_to_string(repo.join("briefs/b-brief.md")).unwrap();
        assert_eq!(id_line(&after), Some(copy.id.as_str()));
        assert!(after.ends_with(BODY));
        assert_eq!(after.lines().filter(|l| l.contains("tug-brief")).count(), 1);

        // Moved away from its place, the original's record follows it.
        fs::rename(
            repo.join("briefs/a-brief.md"),
            repo.join("briefs/c-brief.md"),
        )
        .unwrap();
        let moved = resolve(&paths, &repo, "briefs/c-brief.md").unwrap();
        assert_eq!(
            (moved.id.as_str(), moved.path.as_str()),
            (original.id.as_str(), "briefs/c-brief.md")
        );
    }

    #[test]
    fn an_id_line_from_another_checkout_is_not_this_briefs_record() {
        let (_t, repo, paths) = scratch_repo();
        let other = repo.parent().unwrap().join("other");
        init_git_repo(&other);
        write(&other, "briefs/x-brief.md", BODY);
        let foreign = record(&paths, &other, "briefs/x-brief.md", &[], &By::none()).unwrap();
        let text = fs::read_to_string(other.join("briefs/x-brief.md")).unwrap();
        write(&repo, "briefs/x-brief.md", &text);

        assert!(resolve(&paths, &repo, "briefs/x-brief.md").is_none());
        let here = record(&paths, &repo, "briefs/x-brief.md", &[], &By::none()).unwrap();
        assert!(here.minted);
        assert_ne!(here.id, foreign.id);
        assert_eq!(here.path, "briefs/x-brief.md");
        let theirs = find_brief(&paths, &foreign.id);
        assert_eq!(theirs.len(), 1);
        assert_eq!(theirs[0].1.path, "briefs/x-brief.md");
        assert_eq!(theirs[0].1.project_dir, project_dir_of(&other));
        let ids = brief_ids(&paths);
        assert_eq!(find_brief_in(&ids, &foreign.id), theirs);
        assert_eq!(find_brief_in(&ids, &here.id), find_brief(&paths, &here.id));
    }

    #[test]
    fn a_brief_outside_the_checkout_is_recorded_by_its_absolute_path() {
        let (temp, repo, paths) = scratch_repo();
        let outside = temp.path().join("all-briefs");
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("far-brief.md"), BODY).unwrap();
        let abs = outside.join("far-brief.md");
        let out = record(&paths, &repo, &abs.to_string_lossy(), &[], &By::none()).unwrap();
        assert_eq!(out.path, gateway(&abs).to_string_lossy());
        assert!(out.id_line_written);
        assert_eq!(
            resolve(&paths, &repo, &abs.to_string_lossy()).unwrap().id,
            out.id
        );
        // The same brief named by a climb out of the checkout is the same brief.
        let climb = "../all-briefs/far-brief.md";
        assert_eq!(resolve(&paths, &repo, climb).unwrap().id, out.id);
    }

    #[test]
    fn a_path_through_another_spelling_of_the_checkout_is_inside_it() {
        let (temp, repo, paths) = scratch_repo();
        let alias = temp.path().join("alias");
        std::os::unix::fs::symlink(&repo, &alias).unwrap();
        write(&repo, "briefs/a-brief.md", BODY);
        let through = alias.join("briefs/a-brief.md");
        assert_eq!(
            relative_path(&repo, &through.to_string_lossy()).unwrap(),
            "briefs/a-brief.md"
        );
        // A brief gone from disk is still read through the spelling.
        let gone = alias.join("briefs/gone-brief.md");
        assert_eq!(
            relative_path(&repo, &gone.to_string_lossy()).unwrap(),
            "briefs/gone-brief.md"
        );
        let out = ensure(&paths, &repo, &through.to_string_lossy(), &By::none()).unwrap();
        assert_eq!(out.path, "briefs/a-brief.md");
    }

    #[test]
    fn a_brief_read_inside_an_arc_worktree_is_the_bases_brief() {
        let (_t, repo, paths) = scratch_repo();
        write(&repo, "briefs/x-brief.md", BODY);
        let original = record(&paths, &repo, "briefs/x-brief.md", &[], &By::none()).unwrap();
        commit_all(&repo, "Add the brief");
        git(
            &repo,
            &[
                "worktree",
                "add",
                "-b",
                "tugarc/other",
                ".tug/worktrees/other",
            ],
        );
        let tree = repo.join(".tug/worktrees/other");
        let copy = fs::read_to_string(tree.join("briefs/x-brief.md")).unwrap();
        assert_eq!(id_line(&copy), Some(original.id.as_str()));

        let abs = tree
            .join("briefs/x-brief.md")
            .to_string_lossy()
            .into_owned();
        let spellings = [
            ".tug/worktrees/other/briefs/x-brief.md",
            "./.tug/worktrees/other/briefs/x-brief.md",
            abs.as_str(),
        ];
        for from in [&repo, &tree] {
            for spelling in spellings {
                assert_eq!(
                    relative_path(from, spelling).unwrap(),
                    "briefs/x-brief.md",
                    "{spelling}"
                );
                assert_eq!(
                    resolve(&paths, from, spelling).unwrap().id,
                    original.id,
                    "{spelling}"
                );
                let out = ensure(&paths, from, spelling, &By::none()).unwrap();
                assert!(!out.minted, "{spelling}");
                assert_eq!(out.id, original.id);
                assert_eq!(out.moved_from, None);
            }
        }
        assert_eq!(briefs(&paths, &repo).len(), 1, "no second record");
        let kept = resolve(&paths, &repo, "briefs/x-brief.md").unwrap();
        assert_eq!(kept.path, "briefs/x-brief.md");
    }

    /// A record written as one made before worktree paths were read in their
    /// own tree: `path` kept exactly as given.
    fn stray_by_hand(paths: &Paths, repo: &Path, id: &str, path: &str) {
        let record = BriefRecord {
            version: BASE_VERSION,
            extra: Extra::new(),
            id: id.to_string(),
            created: "2026-12-05T03:04:00Z".into(),
            project_dir: project_dir_of(repo),
            path: path.to_string(),
            paths: vec![BriefPath {
                path: path.to_string(),
                at: "2026-12-05T03:04:00Z".into(),
            }],
            title: None,
            sketches: Vec::new(),
            written_by: None,
            versions: Vec::new(),
            settled: None,
            exit: None,
            dir: brief_root(paths, repo).join(id),
        };
        write_record(&record).unwrap();
    }

    #[test]
    fn a_record_under_either_worktree_spelling_is_reported_with_its_twin() {
        let (_t, repo, paths) = scratch_repo();
        write(&repo, "briefs/twinned-brief.md", BODY);
        let real = record(&paths, &repo, "briefs/twinned-brief.md", &[], &By::none()).unwrap();
        assert!(stray_briefs(&paths).is_empty(), "a whole store has none");

        stray_by_hand(
            &paths,
            &repo,
            "0000aaaa",
            ".tug/worktrees/looks/briefs/twinned-brief.md",
        );
        stray_by_hand(
            &paths,
            &repo,
            "0000bbbb",
            ".tugtree/tugdash__old/briefs/lone-brief.md",
        );
        let before =
            fs::read_to_string(brief_root(&paths, &repo).join("0000aaaa").join(BRIEF_JSON))
                .unwrap();

        let strays = stray_briefs(&paths);
        assert_eq!(strays.len(), 2, "{strays:?}");
        let twinned = &strays[0];
        assert_eq!(twinned.id, "0000aaaa");
        assert_eq!(twinned.path, ".tug/worktrees/looks/briefs/twinned-brief.md");
        assert_eq!(twinned.real_path, "briefs/twinned-brief.md");
        assert_eq!(twinned.twin.as_deref(), Some(real.id.as_str()));
        assert_eq!(
            twinned.repair,
            format!("tugtool brief merge 0000aaaa {}", real.id)
        );
        let lone = &strays[1];
        assert_eq!(lone.id, "0000bbbb");
        assert_eq!(lone.real_path, "briefs/lone-brief.md");
        assert_eq!(lone.twin, None);
        assert_eq!(
            lone.repair,
            "tugtool brief rename 0000bbbb briefs/lone-brief.md"
        );

        // Reporting writes nothing.
        let after = fs::read_to_string(brief_root(&paths, &repo).join("0000aaaa").join(BRIEF_JSON))
            .unwrap();
        assert_eq!(before, after);
        assert_eq!(briefs(&paths, &repo).len(), 3);
    }

    /// A cycle named `name` whose entry 1 links brief `brief_id` at `path`,
    /// and whose sketch A, when `sketch_brief` is given, links that brief.
    fn cycle_linking(
        paths: &Paths,
        repo: &Path,
        name: &str,
        brief_id: &str,
        path: &str,
        sketch_brief: Option<&str>,
    ) -> String {
        let id = crate::cycle::create_cycle(paths, repo, name, None)
            .unwrap()
            .id;
        let _held = crate::cycle::hold_cycle(paths, repo, &id).unwrap();
        let mut record = crate::cycle::load(paths, repo, &id).unwrap();
        record.entries.push(crate::cycle::CycleEntry {
            n: 1,
            brief: path.to_string(),
            brief_id: brief_id.to_string(),
            from: vec!["A".into()],
            added: "2026-12-05T03:04:00Z".into(),
            ..Default::default()
        });
        record.next_n = 2;
        record.sketches.push(
            serde_json::from_value(serde_json::json!({
                "letter": "A",
                "id": "5ce7c4a1",
                "brief": sketch_brief.map(|_| path),
                "brief_id": sketch_brief,
                "added": "2026-12-05T03:04:00Z",
            }))
            .unwrap(),
        );
        crate::cycle::save(&mut record).unwrap();
        id
    }

    #[test]
    fn a_merge_relinks_every_cycle_in_place_and_the_stray_id_still_answers() {
        let (_t, repo, paths) = scratch_repo();
        write(&repo, "briefs/frames-brief.md", BODY);
        let keep = record(&paths, &repo, "briefs/frames-brief.md", &[], &By::none())
            .unwrap()
            .id;
        let stray = "0000aaaa";
        let stray_path = ".tug/worktrees/rig/briefs/frames-brief.md";
        stray_by_hand(&paths, &repo, stray, stray_path);
        update(&brief_root(&paths, &repo).join(stray), |r| {
            r.sketches.push("5ce7c4a1".into());
            r.versions.push(BriefVersion {
                sha: "abc1234".into(),
                at: "2026-12-05T03:05:00Z".into(),
            });
            true
        })
        .unwrap();
        let home = cycle_linking(&paths, &repo, "Home", &keep, "briefs/frames-brief.md", None);
        let looks = cycle_linking(&paths, &repo, "Looks", stray, stray_path, Some(stray));
        // An arc taken off the Looks queue while it held the stray, and the
        // same mark already made under the kept brief, which the merge folds
        // into one.
        {
            let _held = crate::cycle::hold_cycle(&paths, &repo, &looks).unwrap();
            let mut record = crate::cycle::load(&paths, &repo, &looks).unwrap();
            for brief_id in [stray, keep.as_str()] {
                record.taken_off.push(
                    serde_json::from_value(serde_json::json!({
                        "arc_name": "looks-check",
                        "session": "s-1",
                        "brief_id": brief_id,
                    }))
                    .unwrap(),
                );
            }
            crate::cycle::save(&mut record).unwrap();
        }

        let out = merge(&paths, stray, &keep, false, &By::none()).unwrap();
        assert_eq!(out.path, "briefs/frames-brief.md");
        assert_eq!(
            out.relinked,
            vec![
                Relinked {
                    cycle: looks.clone(),
                    entry: Some(1),
                    sketch: None,
                    taken_off: None,
                },
                Relinked {
                    cycle: looks.clone(),
                    entry: None,
                    sketch: Some("A".into()),
                    taken_off: None,
                },
                Relinked {
                    cycle: looks.clone(),
                    entry: None,
                    sketch: None,
                    taken_off: Some("looks-check".into()),
                },
            ]
        );
        assert_eq!(out.sketches_added, vec!["5ce7c4a1".to_string()]);
        assert_eq!(out.paths_added, vec![stray_path.to_string()]);
        assert_eq!(out.versions_added, vec!["abc1234".to_string()]);

        // The entry is on its own cycle still, now linking the real record.
        let moved = &crate::cycle::find_cycle(&paths, &looks)[0].1;
        assert_eq!(moved.entries.len(), 1);
        assert_eq!(moved.entries[0].brief_id, keep);
        assert_eq!(moved.entries[0].brief, "briefs/frames-brief.md");
        assert_eq!(moved.sketches[0].brief_id.as_deref(), Some(keep.as_str()));
        assert_eq!(moved.taken_off.len(), 1, "{:?}", moved.taken_off);
        assert_eq!(moved.taken_off[0].brief_id.as_deref(), Some(keep.as_str()));
        let untouched = &crate::cycle::find_cycle(&paths, &home)[0].1;
        assert_eq!(untouched.entries.len(), 1);
        assert_eq!(untouched.entries[0].brief_id, keep);

        // The stray's id answers with the kept record; the stray is listed
        // nowhere, and its record is kept beside the forwarding.
        let found = find_brief(&paths, stray);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].1.id, keep);
        assert_eq!(found[0].1.path, "briefs/frames-brief.md");
        assert_eq!(
            found[0].1.paths.last().unwrap().path,
            "briefs/frames-brief.md",
            "the current path stays last"
        );
        let ids = brief_ids(&paths);
        for id in [stray, keep.as_str(), "0badf00d", "not-an-id"] {
            assert_eq!(find_brief_in(&ids, id), find_brief(&paths, id), "{id}");
        }
        assert_eq!(briefs(&paths, &repo).len(), 1);
        assert!(stray_briefs(&paths).is_empty());
        let merged = merged_into(&brief_root(&paths, &repo).join(stray)).unwrap();
        assert_eq!(merged.into, keep);
        assert_eq!(merged.record["path"], stray_path);

        // Again: nothing left to fold, nothing left to relink.
        let again = merge(&paths, stray, &keep, false, &By::none()).unwrap();
        assert!(again.relinked.is_empty());
        assert!(again.paths_added.is_empty());
        let lines = work_lines(&paths, &repo);
        assert!(
            lines.iter().any(|l| l.detail["merged_from"] == stray
                && l.object
                    == WorkObject::Brief {
                        brief: keep.clone()
                    }),
            "the merge is logged"
        );
    }

    #[test]
    fn a_merge_of_two_different_briefs_is_refused_unless_forced() {
        let (_t, repo, paths) = scratch_repo();
        write(&repo, "briefs/one-brief.md", BODY);
        write(&repo, "briefs/two-brief.md", BODY);
        let one = record(&paths, &repo, "briefs/one-brief.md", &[], &By::none())
            .unwrap()
            .id;
        let two = record(&paths, &repo, "briefs/two-brief.md", &[], &By::none())
            .unwrap()
            .id;
        stray_by_hand(
            &paths,
            &repo,
            "0000bbbb",
            ".tug/worktrees/rig/briefs/two-brief.md",
        );

        for stray in [two.as_str(), "0000bbbb"] {
            let err = merge(&paths, stray, &one, false, &By::none()).unwrap_err();
            assert!(
                err.to_string().contains("not one brief's two records"),
                "{err}"
            );
        }
        assert!(merge(&paths, &one, &one, false, &By::none()).is_err());
        assert!(merge(&paths, "0000cccc", &one, false, &By::none()).is_err());
        assert_eq!(briefs(&paths, &repo).len(), 3, "nothing was written");

        merge(&paths, &two, &one, true, &By::none()).unwrap();
        assert_eq!(find_brief(&paths, &two)[0].1.id, one);
        let err = merge(&paths, &one, &two, false, &By::none()).unwrap_err();
        assert!(err.to_string().contains("was itself merged into"), "{err}");
    }

    #[test]
    fn a_stray_with_no_twin_is_renamed_in_place_and_keeps_everything() {
        let (_t, repo, paths) = scratch_repo();
        write(&repo, "briefs/held-brief.md", BODY);
        let held = record(&paths, &repo, "briefs/held-brief.md", &[], &By::none())
            .unwrap()
            .id;
        let stray = "0000bbbb";
        let stray_path = ".tugtree/tugdash__old/briefs/lone-brief.md";
        stray_by_hand(&paths, &repo, stray, stray_path);
        update(&brief_root(&paths, &repo).join(stray), |r| {
            r.sketches.push("5ce7c4a1".into());
            r.versions.push(BriefVersion {
                sha: "abc1234".into(),
                at: "2026-12-05T03:05:00Z".into(),
            });
            true
        })
        .unwrap();
        let cycle = cycle_linking(&paths, &repo, "Looks", stray, stray_path, Some(stray));
        assert_eq!(
            stray_briefs(&paths)[0].repair,
            format!("tugtool brief rename {stray} briefs/lone-brief.md")
        );

        // A path another record holds is the merge's, and a path that is
        // not this record's own in its tree is refused without --force.
        let err = rename(&paths, stray, "briefs/held-brief.md", false, &By::none()).unwrap_err();
        assert!(
            err.to_string()
                .contains(&format!("brief {held} already holds")),
            "{err}"
        );
        let err = rename(&paths, stray, "briefs/elsewhere.md", false, &By::none()).unwrap_err();
        assert!(err.to_string().contains("--force"), "{err}");
        assert_eq!(
            find_brief(&paths, stray)[0].1.path,
            stray_path,
            "nothing was written"
        );

        let out = rename(&paths, stray, "./briefs/lone-brief.md", false, &By::none()).unwrap();
        assert_eq!(out.from, stray_path);
        assert_eq!(out.path, "briefs/lone-brief.md");
        assert_eq!(out.relinked.len(), 2, "{:?}", out.relinked);

        let renamed = &find_brief(&paths, stray)[0].1;
        assert_eq!(renamed.id, stray);
        assert_eq!(renamed.path, "briefs/lone-brief.md");
        let kept_paths: Vec<&str> = renamed.paths.iter().map(|p| p.path.as_str()).collect();
        assert_eq!(kept_paths, vec![stray_path, "briefs/lone-brief.md"]);
        assert_eq!(renamed.versions[0].sha, "abc1234");
        assert_eq!(renamed.sketches, vec!["5ce7c4a1".to_string()]);
        let linked = &crate::cycle::find_cycle(&paths, &cycle)[0].1;
        assert_eq!(linked.entries[0].brief_id, stray);
        assert_eq!(linked.entries[0].brief, "briefs/lone-brief.md");
        assert_eq!(linked.sketches[0].brief_id.as_deref(), Some(stray));
        assert_eq!(
            linked.sketches[0].brief.as_deref(),
            Some("briefs/lone-brief.md")
        );
        assert!(stray_briefs(&paths).is_empty(), "the check reports nothing");

        // Again: already there, nothing to relink.
        let again = rename(&paths, stray, "briefs/lone-brief.md", false, &By::none()).unwrap();
        assert!(again.relinked.is_empty());
        assert_eq!(find_brief(&paths, stray)[0].1.paths.len(), 2);
    }

    #[test]
    fn only_a_path_under_a_worktree_loses_its_prefix() {
        assert_eq!(in_its_tree(".tug/worktrees/a/briefs/x.md"), "briefs/x.md");
        assert_eq!(
            in_its_tree(".tugtree/tugdash__a/briefs/x.md"),
            "briefs/x.md"
        );
        for kept in [
            ".tug/worktrees/a",
            ".tug/worktrees/a/",
            ".tug/arcs/a/brief.md",
            "briefs/x.md",
            "/elsewhere/.tug/worktrees/a/x.md",
        ] {
            assert_eq!(in_its_tree(kept), kept);
        }
    }

    fn exit_of(exit: &str) -> ExitReading {
        read_exit(&format!(
            "# A brief\n\n## Decisions\n\n**[B01] An arc.** Not the exit.\n\n## Exit {{#exit}}\n\n{exit}\n\n- a part\n"
        ))
    }

    #[test]
    fn the_exit_kind_is_read_from_its_opening_phrase() {
        let cases: [(&str, ExitKind, bool); 13] = [
            ("**An arc.** Its parts, in order:", ExitKind::Arc, false),
            ("An arc. A likely order:", ExitKind::Arc, false),
            (
                "**An arc**, in this repo alone. Its shape:",
                ExitKind::Arc,
                false,
            ),
            (
                "An arc, or more likely three in order",
                ExitKind::Arc,
                false,
            ),
            (
                "**Two arcs, in turn**, since both edit it.",
                ExitKind::Arc,
                true,
            ),
            (
                "**Arcs, one word at a time.** One name.",
                ExitKind::Arc,
                true,
            ),
            (
                "**A design spike.** A folder under spikes.",
                ExitKind::Spike,
                false,
            ),
            (
                "**A design spike, then an arc.** The spike is first.",
                ExitKind::Spike,
                true,
            ),
            (
                "**A design spike, as the arc `x`**, run once.",
                ExitKind::Spike,
                false,
            ),
            (
                "**A wontfix.** The finding is real.",
                ExitKind::Wontfix,
                false,
            ),
            (
                "**The briefs written from it**, in order:",
                ExitKind::Briefs,
                false,
            ),
            (
                "**Done.** The arc this exit names has landed.",
                ExitKind::Unknown,
                false,
            ),
            ("**Direct work now, then an arc.**", ExitKind::Unknown, true),
        ];
        for (exit, kind, several) in cases {
            let read = exit_of(exit);
            assert_eq!((read.kind, read.several), (kind, several), "{exit}");
        }
        assert_eq!(
            exit_of("**Two arcs, in turn**, since.").phrase,
            "Two arcs, in turn"
        );
        assert_eq!(exit_of("An arc. A likely order:").phrase, "An arc");

        let none = read_exit("# A brief\n\nNo exit at all.\n");
        assert_eq!((none.kind, none.phrase.as_str()), (ExitKind::Unknown, ""));
        let empty = read_exit("# A brief\n\n## Exit\n\n## Non-goals\n\nNothing.\n");
        assert_eq!(empty.kind, ExitKind::Unknown, "an Exit with nothing in it");
    }

    #[test]
    fn record_reads_the_exit_and_refuses_nothing_over_it() {
        let (_t, repo, paths) = scratch_repo();
        write(
            &repo,
            "briefs/a.md",
            "# A\n\n## Exit\n\n**A design spike.** Drawn.\n",
        );
        write(&repo, "briefs/b.md", "# B\n\nNo exit.\n");
        let a = record(&paths, &repo, "briefs/a.md", &[], &By::none()).unwrap();
        let b = record(&paths, &repo, "briefs/b.md", &[], &By::none()).unwrap();
        let read = |id: &str| find_brief(&paths, id).remove(0).1;
        assert_eq!(read(&a.id).exit.unwrap().kind, ExitKind::Spike);
        assert_eq!(read(&b.id).exit.unwrap().kind, ExitKind::Unknown);

        // Recorded again after an edit, the reading follows the brief.
        let text = fs::read_to_string(repo.join("briefs/a.md")).unwrap();
        fs::write(
            repo.join("briefs/a.md"),
            text.replace("A design spike", "An arc"),
        )
        .unwrap();
        record(&paths, &repo, "briefs/a.md", &[], &By::none()).unwrap();
        assert_eq!(read(&a.id).exit.unwrap().kind, ExitKind::Arc);
    }

    #[test]
    fn settle_stores_the_outcome_once_and_names_what_replaced_it() {
        let (_t, repo, paths) = scratch_repo();
        write(&repo, "briefs/a.md", BODY);
        write(&repo, "briefs/b.md", "# B\n");
        let a = record(&paths, &repo, "briefs/a.md", &[], &By::none())
            .unwrap()
            .id;
        let b = record(&paths, &repo, "briefs/b.md", &[], &By::none())
            .unwrap()
            .id;
        let settled = |n: usize| {
            work_lines(&paths, &repo)
                .into_iter()
                .filter(|l| l.kind == WorkKind::BriefSettled)
                .count()
                == n
        };

        let done = settle(&paths, &a, Outcome::Done, None, &By::none()).unwrap();
        assert_eq!(done.settled.as_ref().unwrap().outcome, Outcome::Done);
        assert!(settled(1));
        settle(&paths, &a, Outcome::Done, None, &By::none()).unwrap();
        assert!(settled(1), "saying it again writes nothing");

        let refused = |outcome, by| settle(&paths, &a, outcome, by, &By::none()).is_err();
        assert!(
            refused(Outcome::Replaced, None),
            "replaced names its replacement"
        );
        assert!(refused(Outcome::Done, Some("other-arc")), "done names none");
        assert!(refused(Outcome::Replaced, Some(a.as_str())), "never itself");
        assert!(
            refused(Outcome::Replaced, Some("Not An Arc")),
            "nor a bad name"
        );

        let by_brief = settle(
            &paths,
            &a,
            Outcome::Replaced,
            Some("briefs/b.md"),
            &By::none(),
        );
        let s = by_brief.unwrap().settled.unwrap();
        assert_eq!(s.replaced_by, Some(format!("brief:{b}")));
        let by_id = settle(&paths, &a, Outcome::Replaced, Some(b.as_str()), &By::none());
        assert_eq!(
            by_id.unwrap().settled.unwrap().replaced_by,
            Some(format!("brief:{b}"))
        );
        let by_arc = settle(
            &paths,
            &a,
            Outcome::Replaced,
            Some("liven-import"),
            &By::none(),
        );
        let s = by_arc.unwrap().settled.unwrap();
        assert_eq!(s.replaced_by.as_deref(), Some("arc:liven-import"));
        assert!(settled(3));

        let open = settle(&paths, &a, Outcome::Open, None, &By::none()).unwrap();
        assert_eq!(
            open.settled.unwrap().replaced_by,
            None,
            "open takes it back"
        );
        assert!(settle(&paths, "00ff00ff", Outcome::Done, None, &By::none()).is_err());
    }

    #[test]
    fn unrecorded_names_the_brief_files_no_record_holds() {
        let (_t, repo, paths) = scratch_repo();
        let body = "# Renamed brief\n\nA long enough body that git sees a rename.\n\
                    One line.\nTwo lines.\nThree lines.\nFour lines.\nFive lines.\n";
        write(&repo, "briefs/carried.md", BODY);
        write(&repo, "briefs/by-path.md", "# By path\n");
        write(&repo, "briefs/old-name.md", body);
        write(&repo, "briefs/loose.md", "# Loose\n");
        write(&repo, "briefs/notes.txt", "not a brief\n");
        write(&repo, "briefs/deeper/inner.md", "# Inner\n");
        record(&paths, &repo, "briefs/carried.md", &[], &By::none()).unwrap();
        ensure(&paths, &repo, "briefs/by-path.md", &By::none()).unwrap();
        ensure(&paths, &repo, "briefs/old-name.md", &By::none()).unwrap();
        commit_all(&repo, "Add the briefs");
        git(&repo, &["mv", "briefs/old-name.md", "briefs/new-name.md"]);
        commit_all(&repo, "Rename one");

        let walked = walks();
        let dir = repo.join("briefs");
        assert_eq!(unrecorded(&paths, &repo, &dir), ["briefs/loose.md"]);
        assert_eq!(walks(), walked + 1, "one walk of history for every file");
        assert_eq!(
            resolve(&paths, &repo, "briefs/new-name.md").map(|r| r.path),
            Some("briefs/new-name.md".to_string()),
        );
        assert!(unrecorded(&paths, &repo, &repo.join("absent")).is_empty());
    }
}
