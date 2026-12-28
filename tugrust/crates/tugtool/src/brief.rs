//! Briefs — the `tugtool brief …` namespace.
//!
//! `record` gives a brief its record and id line and, when it came from a
//! sketch or a brief, puts it on its cycle; `show`, `find` and `list` read
//! the records back; `merge` folds a brief's second record into its first,
//! and `rename` gives a record made under a worktree path the path it should
//! have.
//!
//! `dir` answers where a brief is written. The answer is the
//! project's own `briefs/` unless the user set a different one, and the
//! setting lives where every other app-wide preference does — the instance's
//! tugbank, under `dev.tugapp.app` / `briefs-path`.
//!
//! The default lives here, in the binary, and is never written back to the
//! store: an unset key means "the project's `briefs/`", which is a sentence
//! the caption in Settings can state and the CLI can honor without either of
//! them holding a copy of the other's answer.
//!
//! **A brief is never refused over a setting.** No instance, no database file,
//! an unreadable store, a key of the wrong type — every one of them is a state
//! rather than an error, and every one resolves to the default with a line on
//! stderr naming what was skipped.

use std::path::PathBuf;
use std::process::ExitCode;

use serde::Serialize;
use tugarc_core::brief::{self as record, BriefOutcome, BriefRecord, Outcome, Standing};
use tugarc_core::cycle::{self, PlaceBrief, Placed};
use tugarc_core::waits::{self, WaitName};
use tugcore::instance::Paths;
use tugtool_core::briefs::{
    BRIEFS_PATH_DOMAIN, BRIEFS_PATH_KEY, DEFAULT_BRIEFS_TEMPLATE, resolve_briefs_dir,
};

use crate::changes::{self, AppError};
use crate::cli::BriefCommands;
use crate::output::print_ok;

/// The `--json` payload of `brief dir`.
#[derive(Serialize)]
struct BriefDirData {
    dir: String,
    exists: bool,
    /// `"setting"` when the template came from tugbank, `"default"` otherwise.
    source: &'static str,
    project_dir: String,
    template: String,
}

/// Dispatch a `brief` subcommand.
pub fn dispatch(cmd: BriefCommands, json: bool) -> ExitCode {
    let paths = Paths::from_env();
    let (command, result) = match cmd {
        BriefCommands::Dir { ensure } => ("brief dir", run_dir(ensure, json)),
        BriefCommands::Record {
            path,
            sketch,
            from_brief,
            cycle,
            name,
            wait,
            note,
            propose,
            entry,
        } => {
            let req = RecordRequest {
                path: &path,
                sketches: sketch,
                from_brief: from_brief.as_deref(),
                cycle: cycle.as_deref(),
                name: name.as_deref(),
                waits: wait,
                note: note.as_deref(),
                propose: propose.as_deref(),
                entry,
            };
            ("brief record", run_record(&paths, req, json))
        }
        BriefCommands::Stub {
            brief,
            pieces,
            cycle,
            group,
        } => (
            "brief stub",
            run_stub(
                &paths,
                &brief,
                &pieces,
                cycle.as_deref(),
                group.as_deref(),
                json,
            ),
        ),
        BriefCommands::Show { brief } => ("brief show", run_show(&paths, &brief, json)),
        BriefCommands::Take { address, session } => (
            "brief take",
            run_take(&paths, &address, session.as_deref(), json),
        ),
        BriefCommands::Find {
            path,
            sketch,
            session,
        } => (
            "brief find",
            run_find(
                &paths,
                path.as_deref(),
                sketch.as_deref(),
                session.as_deref(),
                json,
            ),
        ),
        BriefCommands::List { unrecorded: true } => ("brief list", run_unrecorded(&paths, json)),
        BriefCommands::List { unrecorded: false } => {
            ("brief list", run_find(&paths, None, None, None, json))
        }
        BriefCommands::Settle {
            brief,
            outcome,
            replaced_by,
        } => (
            "brief settle",
            run_settle(&paths, &brief, outcome.into(), replaced_by.as_deref(), json),
        ),
        BriefCommands::Merge { stray, keep, force } => {
            ("brief merge", run_merge(&paths, &stray, &keep, force, json))
        }
        BriefCommands::Rename { id, path, force } => {
            ("brief rename", run_rename(&paths, &id, &path, force, json))
        }
    };
    changes::finish(command, json, result)
}

fn repo() -> Result<PathBuf, AppError> {
    tugtool_core::find_repo_root().map_err(|e| AppError::Exit1("not_a_repository", e.to_string()))
}

/// What `brief record` was given.
struct RecordRequest<'a> {
    path: &'a str,
    sketches: Vec<String>,
    from_brief: Option<&'a str>,
    cycle: Option<&'a str>,
    name: Option<&'a str>,
    waits: Vec<String>,
    note: Option<&'a str>,
    propose: Option<&'a str>,
    entry: Option<u32>,
}

/// The `--json` payload of `brief record`.
#[derive(Serialize)]
struct RecordPayload {
    brief: BriefOutcome,
    placed: Option<Placed>,
    /// The spike the brief makes, when its Exit is one.
    #[serde(skip_serializing_if = "Option::is_none")]
    spike: Option<String>,
}

/// Record the brief and, when it came from a sketch or a brief, put it on its
/// cycle. The two are one act: a placement that is refused leaves the brief
/// with no id line and no record it did not have.
fn run_record(paths: &Paths, req: RecordRequest, json: bool) -> Result<(), AppError> {
    let repo = repo()?;
    let by = crate::session_identity::work_by(None);
    let path = crate::cycle::brief_path(&repo, req.path);
    let from_brief = req.from_brief.map(|b| crate::cycle::brief_path(&repo, b));
    let (mut waits, mut waits_on) = (Vec::new(), Vec::new());
    for name in &req.waits {
        match waits::resolve(paths, &repo, "", name)? {
            WaitName::Number(n) => waits.push(n),
            WaitName::Record(w) => waits_on.push(w),
        }
    }
    let (outcome, placed) = if req.sketches.is_empty()
        && from_brief.is_none()
        && req.propose.is_none()
        && req.entry.is_none()
    {
        let outcome = record::record(paths, &repo, &path, &req.sketches, &by)?;
        (outcome, None)
    } else {
        let (outcome, placed) = cycle::record_and_place(
            paths,
            &repo,
            PlaceBrief {
                brief: &path,
                sketch: req.sketches.first().map(String::as_str),
                from_brief: from_brief.as_deref(),
                propose: req.propose,
                cycle: req.cycle,
                name: req.name,
                waits,
                waits_on,
                note: req.note,
                entry: req.entry,
                by: &by,
            },
            &req.sketches,
        )?;
        (outcome, Some(placed))
    };
    // A question put on no cycle yet is recorded all the same, in the
    // brief's own project; one put on a cycle is kept where the cycle is.
    let keeps = match &placed {
        Some(_) => repo,
        None => outcome.home(&repo),
    };
    let spike = tugarc_core::spike_brief::record(paths, &keeps, &outcome.id, &by)?.map(|s| s.id);
    if json {
        print_ok(
            "brief record",
            RecordPayload {
                brief: outcome,
                placed,
                spike,
            },
        );
    } else {
        println!("{}", outcome.id);
    }
    Ok(())
}

/// Where a brief sits on a cycle: an entry that holds it, or a sketch it
/// wrote up.
#[derive(Serialize)]
struct Placement {
    cycle: String,
    /// The cycle's checkout, when it is not the brief's.
    #[serde(skip_serializing_if = "Option::is_none")]
    project: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    n: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    letter: Option<String>,
}

/// The `--json` payload of `brief show`.
#[derive(Serialize)]
struct ShowPayload {
    #[serde(flatten)]
    record: BriefRecord,
    placements: Vec<Placement>,
    /// How it stands: its outcome, said or derived.
    standing: Standing,
}

/// Fold record `stray` into record `keep` and say what moved.
fn run_merge(
    paths: &Paths,
    stray: &str,
    keep: &str,
    force: bool,
    json: bool,
) -> Result<(), AppError> {
    let by = crate::session_identity::work_by(None);
    let outcome = record::merge(paths, stray, keep, force, &by)?;
    if json {
        print_ok("brief merge", &outcome);
        return Ok(());
    }
    println!(
        "brief {} merged into {}  {}",
        outcome.stray, outcome.keep, outcome.path
    );
    for r in &outcome.relinked {
        match (r.entry, &r.sketch) {
            (Some(n), _) => println!("relinked  entry {n} of cycle {}", r.cycle),
            (None, Some(letter)) => println!("relinked  sketch {letter} of cycle {}", r.cycle),
            (None, None) => {
                if let Some(arc) = &r.taken_off {
                    println!("relinked  arc {arc} taken off cycle {}", r.cycle);
                }
            }
        }
    }
    for s in &outcome.sketches_added {
        println!("sketch    {s}");
    }
    for p in &outcome.paths_added {
        println!("path      {p}");
    }
    for v in &outcome.versions_added {
        println!("version   {v}");
    }
    Ok(())
}

/// Give record `id` the path `path` and say what moved.
fn run_rename(
    paths: &Paths,
    id: &str,
    path: &str,
    force: bool,
    json: bool,
) -> Result<(), AppError> {
    let by = crate::session_identity::work_by(None);
    let outcome = record::rename(paths, id, path, force, &by)?;
    if json {
        print_ok("brief rename", &outcome);
        return Ok(());
    }
    println!("brief {}  {} -> {}", outcome.id, outcome.from, outcome.path);
    for r in &outcome.relinked {
        match (r.entry, &r.sketch) {
            (Some(n), _) => println!("relinked  entry {n} of cycle {}", r.cycle),
            (None, Some(letter)) => println!("relinked  sketch {letter} of cycle {}", r.cycle),
            (None, None) => {
                if let Some(arc) = &r.taken_off {
                    println!("relinked  arc {arc} taken off cycle {}", r.cycle);
                }
            }
        }
    }
    Ok(())
}

/// Whether `text` is shaped like a record id: eight lowercase hex characters.
fn looks_like_id(text: &str) -> bool {
    text.len() == 8 && text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// The record `brief` names: an id, read from any checkout, or a path in
/// this one. Exit 3 when none answers.
fn find_record(paths: &Paths, brief: &str) -> Result<BriefRecord, AppError> {
    let found = if looks_like_id(brief) {
        record::find_brief(paths, brief)
            .into_iter()
            .next()
            .map(|(_, r)| r)
    } else {
        let repo = repo()?;
        record::resolve_anywhere(paths, &repo, &crate::cycle::brief_path(&repo, brief))
    };
    found.ok_or_else(|| {
        AppError::Exit3(
            "brief_absent",
            format!("no brief record answers for {brief}"),
        )
    })
}

/// The words a standing is shown in: `done`, or `done (derived)` when no
/// settlement said it.
fn standing_text(standing: Standing) -> String {
    if standing.derived {
        format!("{} (derived)", standing.outcome.as_str())
    } else {
        standing.outcome.as_str().to_string()
    }
}

/// Record the work a brief promised as stubs on its cycle, and
/// say where each one is.
fn run_stub(
    paths: &Paths,
    brief: &str,
    pieces: &[String],
    cycle: Option<&str>,
    group: Option<&str>,
    json: bool,
) -> Result<(), AppError> {
    let repo = repo()?;
    let brief = if looks_like_id(brief) {
        brief.to_string()
    } else {
        crate::cycle::brief_path(&repo, brief)
    };
    let placed = cycle::add_stubs(paths, &repo, &brief, pieces, cycle, group)?;
    if json {
        print_ok("brief stub", &placed);
        return Ok(());
    }
    for (p, piece) in placed.iter().zip(pieces) {
        let n = p.n.unwrap_or_default();
        let how = match p.outcome {
            cycle::Outcome::Already => "already a stub",
            _ => "stub",
        };
        println!("{}  entry {n}  {how}: {}", p.cycle, piece.trim());
    }
    Ok(())
}

/// Take up a stub for the calling session, and print what it
/// holds.
fn run_take(
    paths: &Paths,
    address: &str,
    session: Option<&str>,
    json: bool,
) -> Result<(), AppError> {
    let repo = repo()?;
    let (cycle_id, n) = address
        .rsplit_once('/')
        .and_then(|(c, n)| Some((c.trim(), n.trim().parse::<u32>().ok()?)))
        .filter(|(c, _)| !c.is_empty())
        .ok_or_else(|| {
            AppError::Exit1(
                "bad_address",
                format!("`{address}` is not an entry's address: write `<cycle>/<n>`"),
            )
        })?;
    let session_id = crate::session_identity::resolve_soft(session)
        .map(|r| r.session_id)
        .ok_or_else(|| {
            AppError::Exit1(
                "failed",
                "no session — pass --session or set TUG_SESSION_ID".to_string(),
            )
        })?;
    let up = cycle::take_stub(paths, &repo, cycle_id, n, &session_id)?;
    if json {
        print_ok("brief take", &up);
        return Ok(());
    }
    println!("{}  entry {}  taken up: {}", up.cycle, up.n, up.text);
    println!("promised by {}", up.promised_by);
    if let Some(group) = &up.group {
        println!("group {group}");
    }
    if let Some(from) = &up.from_session {
        println!("taken over from session {from}");
    }
    Ok(())
}

/// Say what became of a brief and print how it now stands.
fn run_settle(
    paths: &Paths,
    brief: &str,
    outcome: Outcome,
    replaced_by: Option<&str>,
    json: bool,
) -> Result<(), AppError> {
    let found = find_record(paths, brief)?;
    let by = crate::session_identity::work_by(None);
    let settled = record::settle(paths, &found.id, outcome, replaced_by, &by)?;
    if json {
        print_ok("brief settle", &settled);
        return Ok(());
    }
    let replaced = settled
        .settled
        .as_ref()
        .and_then(|s| s.replaced_by.as_deref())
        .map(|r| format!(" by {r}"))
        .unwrap_or_default();
    println!(
        "{}  {}  {}{replaced}",
        settled.id,
        settled.path,
        outcome.as_str()
    );
    Ok(())
}

/// The `--json` payload of `brief list --unrecorded`.
#[derive(Serialize)]
struct UnrecordedPayload {
    /// The briefs directory that was read.
    dir: String,
    /// Each brief file in it with no record, relative to the project root.
    unrecorded: Vec<String>,
}

/// Every brief file in the briefs directory that has no record.
fn run_unrecorded(paths: &Paths, json: bool) -> Result<(), AppError> {
    let repo = repo()?;
    let dir = briefs_dir()?;
    let unrecorded = record::unrecorded(paths, &repo, &dir);
    if json {
        print_ok(
            "brief list",
            UnrecordedPayload {
                dir: dir.to_string_lossy().into_owned(),
                unrecorded,
            },
        );
        return Ok(());
    }
    for path in &unrecorded {
        println!("{path}");
    }
    Ok(())
}

fn run_show(paths: &Paths, brief: &str, json: bool) -> Result<(), AppError> {
    let mut found = find_record(paths, brief)?;
    let project = PathBuf::from(&found.project_dir);
    if let Err(e) = record::refresh_versions(paths, &project, &mut found) {
        eprintln!("brief show: could not read the brief's commits: {e}");
    }
    let standing = record::standings(paths, &project, std::slice::from_ref(&found))[0];
    let mut placements = Vec::new();
    for c in cycle::all_cycles(paths) {
        let elsewhere = (c.project_dir != found.project_dir).then(|| c.project_dir.clone());
        for e in c.entries.iter().filter(|e| e.of_brief(&found.id)) {
            placements.push(Placement {
                cycle: c.id.clone(),
                project: elsewhere.clone(),
                n: Some(e.n),
                letter: None,
            });
        }
        for s in c
            .sketches
            .iter()
            .filter(|s| s.brief_id.as_deref() == Some(found.id.as_str()))
        {
            placements.push(Placement {
                cycle: c.id.clone(),
                project: elsewhere.clone(),
                n: None,
                letter: Some(s.letter.clone()),
            });
        }
    }
    if json {
        print_ok(
            "brief show",
            ShowPayload {
                record: found,
                placements,
                standing,
            },
        );
        return Ok(());
    }
    println!("{}  {}", found.id, found.path);
    if let Some(title) = &found.title {
        println!("title     {title}");
    }
    let replaced = found
        .settled
        .as_ref()
        .and_then(|s| s.replaced_by.as_deref())
        .map(|r| format!(" by {r}"))
        .unwrap_or_default();
    println!("outcome   {}{replaced}", standing_text(standing));
    if let Some(exit) = &found.exit {
        let several = if exit.several {
            ", promises several"
        } else {
            ""
        };
        println!("exit      {}{several}", exit.kind.as_str());
    }
    if !found.sketches.is_empty() {
        println!("sketches  {}", found.sketches.join(", "));
    }
    for v in &found.versions {
        println!("version   {}  {}", v.sha, v.at);
    }
    for p in &placements {
        let at = match &p.project {
            Some(project) => format!("  in {project}"),
            None => String::new(),
        };
        match (p.n, &p.letter) {
            (Some(n), _) => println!("entry     {}  {n}{at}", p.cycle),
            (None, Some(letter)) => println!("sketch    {}  {letter}{at}", p.cycle),
            (None, None) => {}
        }
    }
    Ok(())
}

/// One brief in a `find` or `list` answer.
#[derive(Serialize)]
struct ListedBrief {
    id: String,
    path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    title: Option<String>,
    updated: String,
    /// Its outcome, said or derived.
    outcome: Outcome,
    /// Whether no settlement said the outcome.
    derived: bool,
    /// What its Exit says it spawns, when it was read.
    #[serde(skip_serializing_if = "Option::is_none")]
    exit: Option<record::ExitKind>,
}

/// This checkout's briefs that match, the most recently changed first: the
/// one at `path`, the ones `sketch` led to, the ones `session` wrote, or
/// every one when nothing narrows it.
fn run_find(
    paths: &Paths,
    path: Option<&str>,
    sketch: Option<&str>,
    session: Option<&str>,
    json: bool,
) -> Result<(), AppError> {
    let repo = repo()?;
    let found: Vec<BriefRecord> = match path {
        Some(path) => record::resolve(paths, &repo, &crate::cycle::brief_path(&repo, path))
            .into_iter()
            .collect(),
        None => record::briefs(paths, &repo)
            .into_iter()
            .filter(|b| sketch.is_none_or(|s| b.sketches.iter().any(|k| k == s)))
            .filter(|b| session.is_none_or(|s| b.written_by.as_deref() == Some(s)))
            .collect(),
    };
    let standings = record::standings(paths, &repo, &found);
    let listed: Vec<ListedBrief> = found
        .into_iter()
        .zip(standings)
        .map(|(b, s)| ListedBrief {
            updated: b.updated().to_string(),
            outcome: s.outcome,
            derived: s.derived,
            exit: b.exit.map(|e| e.kind),
            id: b.id,
            path: b.path,
            title: b.title,
        })
        .collect();
    let command = if path.is_none() && sketch.is_none() && session.is_none() {
        "brief list"
    } else {
        "brief find"
    };
    if json {
        print_ok(command, listed);
        return Ok(());
    }
    for b in &listed {
        let standing = standing_text(Standing {
            outcome: b.outcome,
            derived: b.derived,
        });
        let title = b.title.as_deref().unwrap_or("");
        println!("{}  {}  {standing}  {title}", b.id, b.path);
    }
    Ok(())
}

/// Read the briefs-path template out of the instance's tugbank.
///
/// `None` for every state that is not a stored non-empty string: no instance,
/// no database file yet, a store that will not open, a missing key, a value of
/// another type. The store is opened only when the file already exists, so a
/// short-lived CLI never creates one.
fn read_briefs_template() -> Option<String> {
    let path = tugcore::instance::tugbank_db_path()?;
    if !path.is_file() {
        return None;
    }
    let store = match tugbank_core::DefaultsStore::open(&path) {
        Ok(store) => store,
        Err(e) => {
            eprintln!("brief dir: reading the briefs-path setting: {e}; using the default");
            return None;
        }
    };
    let domain = match store.domain(BRIEFS_PATH_DOMAIN) {
        Ok(domain) => domain,
        Err(e) => {
            eprintln!("brief dir: reading the briefs-path setting: {e}; using the default");
            return None;
        }
    };
    match domain.get(BRIEFS_PATH_KEY) {
        Ok(Some(tugbank_core::Value::String(s))) if !s.is_empty() => Some(s),
        Ok(_) => None,
        Err(e) => {
            eprintln!("brief dir: reading the briefs-path setting: {e}; using the default");
            None
        }
    }
}

/// The project root, the briefs-path template, and where the template came
/// from: `"setting"` or `"default"`.
fn briefs_template() -> Result<(PathBuf, String, &'static str), AppError> {
    let project_dir = tugtool_core::find_project_root().map_err(|_| {
        AppError::Exit1(
            "failed",
            "not inside a project — run from a checkout".to_string(),
        )
    })?;
    let (template, source) = match read_briefs_template() {
        Some(t) => (t, "setting"),
        None => (DEFAULT_BRIEFS_TEMPLATE.to_string(), "default"),
    };
    Ok((project_dir, template, source))
}

/// The directory a brief is written to.
pub(crate) fn briefs_dir() -> Result<PathBuf, AppError> {
    let (project_dir, template, _) = briefs_template()?;
    Ok(resolve_briefs_dir(&project_dir, &template))
}

fn run_dir(ensure: bool, json: bool) -> Result<(), AppError> {
    let (project_dir, template, source) = briefs_template()?;
    let dir = resolve_briefs_dir(&project_dir, &template);

    if ensure {
        std::fs::create_dir_all(&dir).map_err(|e| {
            AppError::Exit1("failed", format!("cannot create {}: {e}", dir.display()))
        })?;
    }

    if json {
        print_ok(
            "brief dir",
            BriefDirData {
                dir: dir.to_string_lossy().into_owned(),
                exists: dir.is_dir(),
                source,
                project_dir: project_dir.to_string_lossy().into_owned(),
                template,
            },
        );
    } else {
        println!("{}", dir.display());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::{Path, PathBuf};

    #[test]
    fn the_default_template_is_the_projects_own_briefs() {
        let dir = resolve_briefs_dir(Path::new("/tmp/proj"), DEFAULT_BRIEFS_TEMPLATE);
        assert_eq!(dir, PathBuf::from("/tmp/proj/briefs"));
    }

    #[test]
    fn an_absolute_template_is_used_as_written() {
        let dir = resolve_briefs_dir(Path::new("/tmp/proj"), "/Users/x/all-briefs");
        assert_eq!(dir, PathBuf::from("/Users/x/all-briefs"));
    }

    #[test]
    fn a_relative_template_resolves_under_the_project() {
        let dir = resolve_briefs_dir(Path::new("/tmp/proj"), "writing");
        assert_eq!(dir, PathBuf::from("/tmp/proj/writing"));
    }

    #[test]
    fn every_placeholder_is_replaced() {
        let dir = resolve_briefs_dir(
            Path::new("/tmp/proj"),
            "{project_dir}/docs/{project_dir}/briefs",
        );
        assert_eq!(dir, PathBuf::from("/tmp/proj/docs/tmp/proj/briefs"));
    }
}
