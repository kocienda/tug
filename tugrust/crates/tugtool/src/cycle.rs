//! `tugtool cycle create|rename|add-entry|add-from|add-sketch|attach|place|queue|statement|stated|keep|drop|shelve|unshelve|complete|uncomplete|find|list|show|check` —
//! a cycle's record, written and read back, and the arc statements that
//! queue its arcs: checked before they are written, and listed after.
//!
//! A cycle is a container of related arcs, briefs and sketches. The writing
//! verbs act on this checkout's cycles; `show` reads a cycle by id from any
//! checkout's store on this machine, so it needs no repository, and `check`
//! reads every cycle on the machine for a broken chain, and every checkout
//! that keeps cycles for a live arc on none of them. Every entry's state
//! is derived from the arc log as it is read, never stored, and so is
//! whether the cycle is finished. Shelved is stored, by `shelve`, and the
//! move to Completed by `complete`; a finished cycle is closed once it is
//! moved, or when nothing on it landed. `list` leaves a closed or shelved
//! cycle out unless `--all` is passed, and every other verb reads it like
//! any other.

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use tugarc_core::brief::StrayBrief;
use tugarc_core::cycle::{
    self, ChainBreak, CycleArc, CycleView, DroppedItem, EntryState, EntryWork, LineageRepair,
    NewEntry, Outcome, PlaceArc, Placed, QueueArc, UnattachedArc,
};
use tugarc_core::statement::{self, StatedArc};
use tugarc_core::waits::{self, WaitName};
use tugcore::instance::Paths;

use crate::changes::AppError;
use crate::cli::CycleCommands;
use crate::output::print_ok;

/// The exit `show` leaves when the id is not on this machine: a third
/// answer, not a failure, as `sketch show` answers an absent sketch.
const EXIT_ABSENT: u8 = 3;

pub fn dispatch(cmd: CycleCommands, json: bool) -> ExitCode {
    let paths = Paths::from_env();
    let (command, result) = match cmd {
        CycleCommands::Create { name } => ("cycle create", run_create(&paths, &name, json)),
        CycleCommands::AddEntry {
            id,
            brief,
            wait,
            from,
            note,
        } => (
            "cycle add-entry",
            run_add_entry(&paths, &id, &brief, wait, from, note, json),
        ),
        CycleCommands::AddFrom { id, n, from } => {
            ("cycle add-from", run_add_from(&paths, &id, n, from, json))
        }
        CycleCommands::Wait {
            id,
            n,
            waits,
            remove,
        } => ("cycle wait", run_wait(&paths, &id, n, &waits, remove, json)),
        CycleCommands::AddSketch { id, sketch, brief } => (
            "cycle add-sketch",
            run_add_sketch(&paths, &id, &sketch, brief.as_deref(), json),
        ),
        CycleCommands::Attach { id, n, arc } => {
            ("cycle attach", run_attach(&paths, &id, n, &arc, json))
        }
        CycleCommands::Rename { id, name } => {
            ("cycle rename", run_rename(&paths, &id, &name, json))
        }
        CycleCommands::Emblem { id, emblem, tint } => (
            "cycle emblem",
            run_emblem(&paths, &id, &emblem, tint.as_deref(), json),
        ),
        CycleCommands::Find { brief, sketch, arc } => (
            "cycle find",
            match arc {
                Some(arc) => run_find_arc(&paths, &arc, json),
                None => run_find(&paths, brief.as_deref(), sketch.as_deref(), json),
            },
        ),
        CycleCommands::Place {
            arc,
            brief,
            sketch,
            name,
        } => (
            "cycle place",
            run_place(
                &paths,
                &arc,
                &brief,
                sketch.as_deref(),
                name.as_deref(),
                json,
            ),
        ),
        CycleCommands::Queue {
            arc,
            brief,
            cycle,
            label,
            wait,
            after,
            from,
            turn,
        } => {
            let req = QueueRequest {
                arc: &arc,
                brief: &brief,
                cycle: cycle.as_deref(),
                label: label.as_deref(),
                waits: wait,
                after: after.as_deref(),
                from,
                turn,
            };
            ("cycle queue", run_queue(&paths, req, json))
        }
        CycleCommands::Statement { source } => {
            ("cycle statement", run_statement(&paths, &source, json))
        }
        CycleCommands::Stated => ("cycle stated", run_stated(&paths, json)),
        CycleCommands::Keep { id, note } => {
            ("cycle keep", run_keep(&paths, &id, note.as_deref(), json))
        }
        CycleCommands::Propose { id, letter, reason } => (
            "cycle propose",
            run_propose(&paths, &id, &letter, &reason, json),
        ),
        CycleCommands::Drop { id, item, all } => (
            "cycle drop",
            match item {
                Some(item) if !all => run_drop(&paths, &id, &item, json),
                _ => run_drop_all(&paths, &id, json),
            },
        ),
        CycleCommands::Shelve { id } => ("cycle shelve", run_shelve(&paths, &id, true, json)),
        CycleCommands::Unshelve { id } => ("cycle unshelve", run_shelve(&paths, &id, false, json)),
        CycleCommands::Complete { id } => ("cycle complete", run_complete(&paths, &id, true, json)),
        CycleCommands::Uncomplete { id } => {
            ("cycle uncomplete", run_complete(&paths, &id, false, json))
        }
        CycleCommands::Group {
            id,
            entries,
            label,
            clear: _,
        } => (
            "cycle group",
            run_group(&paths, &id, &entries, label.as_deref(), json),
        ),
        CycleCommands::List { all } => ("cycle list", run_list(&paths, all, json)),
        CycleCommands::Show { id } => return run_show(&paths, &id, json),
        CycleCommands::Check { repair } => return run_check(&paths, repair, json),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => e.report(command, json),
    }
}

fn repo() -> Result<PathBuf, AppError> {
    tugtool_core::find_repo_root().map_err(|e| AppError::Exit1("not_a_repository", e.to_string()))
}

#[derive(Serialize)]
struct CreatePayload {
    id: String,
    name: String,
}

#[derive(Serialize)]
struct EmblemPayload {
    id: String,
    emblem: String,
    tint: Option<u8>,
}

/// A `--tint` as typed: `none` is the ink, a whole number 1 to 8 a hue.
fn typed_tint(tint: Option<&str>) -> Result<Option<u8>, AppError> {
    match tint.map(str::trim) {
        None => Ok(None),
        Some(t) if t.eq_ignore_ascii_case("none") => Ok(None),
        Some(t) => t
            .parse::<u8>()
            .ok()
            .filter(|n| (1..=tugcore::emblems::EMBLEM_TINTS).contains(n))
            .map(Some)
            .ok_or_else(|| {
                AppError::from(tugarc_core::ArcError::Refused(format!(
                    "--tint is 1 to {} or none, not `{t}`",
                    tugcore::emblems::EMBLEM_TINTS
                )))
            }),
    }
}

fn run_emblem(
    paths: &Paths,
    id: &str,
    emblem: &str,
    tint: Option<&str>,
    json: bool,
) -> Result<(), AppError> {
    let repo = repo()?;
    let tint = typed_tint(tint)?;
    let set = cycle::set_look(paths, &repo, id, emblem, tint)?;
    // The pick marks the rotation; a record that cannot be opened or written
    // costs the mark and never the emblem already written.
    match tugcore::emblem_rotation::EmblemRotation::open(&paths.emblem_rotation_db)
        .and_then(|rotation| rotation.mark(emblem))
    {
        Ok(()) => {}
        Err(error) => eprintln!("warning: the emblem rotation was not marked: {error}"),
    }
    let emblem = set.emblem.unwrap_or_default();
    if json {
        print_ok(
            "cycle emblem",
            EmblemPayload {
                id: set.id,
                emblem,
                tint: set.tint,
            },
        );
    } else {
        println!("{emblem}");
    }
    Ok(())
}

/// The calling session's live segment, through the one reader of the
/// variable ([P01]); with no instance to ask, the posted id is the answer.
/// `create` records it as the cycle's author, which nothing reads to find a
/// cycle: a session works on records and never owns one ([L41]).
fn writer() -> Option<String> {
    crate::session_identity::resolve_soft(None).map(|r| r.session_id)
}

fn run_create(paths: &Paths, name: &str, json: bool) -> Result<(), AppError> {
    let repo = repo()?;
    let made = cycle::create_cycle(paths, &repo, name, writer().as_deref())?;
    if json {
        print_ok(
            "cycle create",
            CreatePayload {
                id: made.id,
                name: made.name,
            },
        );
    } else {
        println!("{}", made.id);
    }
    Ok(())
}

fn run_rename(paths: &Paths, id: &str, name: &str, json: bool) -> Result<(), AppError> {
    let repo = repo()?;
    let renamed = cycle::rename_cycle(paths, &repo, id, name)?;
    if json {
        print_ok(
            "cycle rename",
            CreatePayload {
                id: renamed.id,
                name: renamed.name,
            },
        );
    } else {
        println!("{}", renamed.name);
    }
    Ok(())
}

fn run_find(
    paths: &Paths,
    brief: Option<&str>,
    sketch: Option<&str>,
    json: bool,
) -> Result<(), AppError> {
    let repo = repo()?;
    let found = match (brief, sketch) {
        (Some(brief), _) => cycle::find_by_brief(paths, &repo, &brief_path(&repo, brief)),
        (None, Some(sketch)) => cycle::find_by_sketch(paths, &repo, sketch),
        (None, None) => None,
    };
    if json {
        print_ok("cycle find", found);
    } else if let Some(found) = found {
        match (found.n, found.letter) {
            (Some(n), _) => println!("{}  {n}", found.id),
            (None, Some(letter)) => println!("{}  {letter}", found.id),
            (None, None) if !found.from.is_empty() => {
                println!("{}  from {}", found.id, found.from.join(","))
            }
            (None, None) => println!("{}", found.id),
        }
    }
    Ok(())
}

/// The entry in this checkout queued for arc `arc`, or carrying it: the
/// most recently changed cycle first, and within it the latest entry, so a
/// rerun answers before the run it repeats.
fn run_find_arc(paths: &Paths, arc: &str, json: bool) -> Result<(), AppError> {
    let repo = repo()?;
    let found = cycle::cycles(paths, &repo).into_iter().find_map(|record| {
        record
            .entries
            .iter()
            .rev()
            .find(|e| {
                e.arc_name.as_deref() == Some(arc) || e.arc.as_ref().is_some_and(|a| a.name == arc)
            })
            .map(|e| cycle::BriefFound {
                id: record.id.clone(),
                n: Some(e.n),
                letter: None,
                from: Vec::new(),
            })
    });
    if json {
        print_ok("cycle find", found);
    } else if let Some(found) = found {
        println!("{}  {}", found.id, found.n.unwrap_or_default());
    }
    Ok(())
}

/// Print a placement: `<cycle>  <n or letter>  <outcome>`.
fn print_placed(command: &str, placed: Placed, json: bool) {
    if json {
        print_ok(command, placed);
        return;
    }
    let at = match (placed.n, &placed.letter) {
        (Some(n), _) => n.to_string(),
        (None, Some(letter)) => letter.clone(),
        (None, None) => "-".to_string(),
    };
    println!("{}  {at}  {}", placed.cycle, outcome_word(placed.outcome));
}

fn outcome_word(outcome: Outcome) -> &'static str {
    match outcome {
        Outcome::Already => "already",
        Outcome::Filled => "filled",
        Outcome::Added => "added",
        Outcome::Started => "started",
        Outcome::Named => "named",
        Outcome::Linked => "linked",
    }
}

fn run_place(
    paths: &Paths,
    arc: &str,
    brief: &str,
    sketch: Option<&str>,
    name: Option<&str>,
    json: bool,
) -> Result<(), AppError> {
    let repo = repo()?;
    let by = crate::session_identity::work_by(None);
    let brief = brief_path(&repo, brief);
    let placed = cycle::place_arc(
        paths,
        &repo,
        PlaceArc {
            arc,
            brief: &brief,
            sketch,
            name,
            by: &by,
        },
    )?;
    print_placed("cycle place", placed, json);
    Ok(())
}

/// What `cycle queue` was given.
struct QueueRequest<'a> {
    arc: &'a str,
    brief: &'a str,
    cycle: Option<&'a str>,
    label: Option<&'a str>,
    waits: Vec<String>,
    after: Option<&'a str>,
    from: Vec<String>,
    turn: Option<u32>,
}

fn run_queue(paths: &Paths, req: QueueRequest, json: bool) -> Result<(), AppError> {
    let repo = repo()?;
    let by = crate::session_identity::work_by(req.turn);
    let brief = brief_path(&repo, req.brief);
    let (waits, records) = split_waits(paths, &repo, req.waits)?;
    let placed = cycle::queue_arc(
        paths,
        &repo,
        QueueArc {
            arc: req.arc,
            brief: &brief,
            cycle: req.cycle,
            label: req.label,
            waits,
            after: req.after,
            from: req.from,
            by: &by,
        },
    )?;
    add_record_waits(paths, &repo, &placed, &records)?;
    print_placed("cycle queue", placed, json);
    Ok(())
}

/// Split written waits into entry numbers and the records outside the
/// cycle, checking every record name before anything is placed, so a
/// placement is never written beside a wait that names nothing.
pub(crate) fn split_waits(
    paths: &Paths,
    repo: &Path,
    names: Vec<String>,
) -> Result<(Vec<u32>, Vec<String>), AppError> {
    let mut numbers = Vec::new();
    let mut records = Vec::new();
    for name in names {
        match waits::resolve(paths, repo, "", &name)? {
            WaitName::Number(n) => numbers.push(n),
            WaitName::Record(_) => records.push(name),
        }
    }
    Ok((numbers, records))
}

/// Put the record waits on the entry `placed` names, when there are any.
pub(crate) fn add_record_waits(
    paths: &Paths,
    repo: &Path,
    placed: &cycle::Placed,
    records: &[String],
) -> Result<(), AppError> {
    if let (false, Some(n)) = (records.is_empty(), placed.n) {
        waits::add_waits(paths, repo, &placed.cycle, n, records)?;
    }
    Ok(())
}

#[derive(Serialize)]
struct WaitPayload {
    id: String,
    n: u32,
    waits: Vec<String>,
    changed: bool,
}

/// `cycle wait`: add waits to an entry, or with `remove` take them off, and
/// print every wait it now has.
fn run_wait(
    paths: &Paths,
    id: &str,
    n: u32,
    names: &[String],
    remove: bool,
    json: bool,
) -> Result<(), AppError> {
    let repo = repo()?;
    let changed = if remove {
        waits::remove_waits(paths, &repo, id, n, names)?;
        true
    } else {
        waits::add_waits(paths, &repo, id, n, names)?
    };
    let record = cycle::find_cycle(paths, id)
        .into_iter()
        .next()
        .map(|(_, r)| r)
        .ok_or_else(|| {
            AppError::from(tugarc_core::error::ArcError::Refused(format!(
                "no cycle {id}"
            )))
        })?;
    let all = record.entry(n).map(wait_words).unwrap_or_default();
    if json {
        print_ok(
            "cycle wait",
            WaitPayload {
                id: id.to_string(),
                n,
                waits: all,
                changed,
            },
        );
    } else {
        println!("{id}  entry {n}  {}", waits_line(&all, remove, changed));
    }
    Ok(())
}

/// What `cycle wait` says of the waits an entry now has.
fn waits_line(all: &[String], removed: bool, changed: bool) -> String {
    match (all.is_empty(), removed, changed) {
        (true, _, _) => "waits on nothing".to_string(),
        (false, true, _) => format!("still waits on {}", all.join(", ")),
        (false, false, true) => format!("waits on {}", all.join(", ")),
        (false, false, false) => format!("already waits on {}", all.join(", ")),
    }
}

/// Every wait of an entry as it is written: its numbers, then its records.
fn wait_words(e: &cycle::CycleEntry) -> Vec<String> {
    e.waits
        .iter()
        .map(u32::to_string)
        .chain(e.waits_on.iter().map(ToString::to_string))
        .collect()
}

#[derive(Serialize)]
struct KeepPayload {
    id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    note: Option<String>,
}

/// `cycle keep`: one `cycle.keep` line naming a cycle of this checkout that
/// is neither closed nor shelved, by the calling session.
fn run_keep(paths: &Paths, id: &str, note: Option<&str>, json: bool) -> Result<(), AppError> {
    use tugarc_core::work_log::{self, WorkKind, WorkObject};
    let repo = repo()?;
    let record = cycle::cycles(paths, &repo)
        .into_iter()
        .find(|r| r.id == id)
        .ok_or_else(|| {
            AppError::Exit1("cycle_absent", format!("this checkout has no cycle {id}"))
        })?;
    if cycle::view_cycle(paths, &record).closed {
        return Err(AppError::Exit1(
            "cycle_closed",
            format!("cycle {id} is closed: the keeper leaves finished work alone"),
        ));
    }
    if record.shelved.is_some() {
        return Err(AppError::Exit1(
            "cycle_shelved",
            format!(
                "cycle {id} is shelved: the keeper leaves it alone until `tugtool cycle unshelve {id}`"
            ),
        ));
    }
    let note = note
        .map(str::trim)
        .filter(|n| !n.is_empty())
        .map(String::from);
    let detail = match &note {
        Some(note) => serde_json::json!({ "note": note }),
        None => serde_json::json!({}),
    };
    let by = crate::session_identity::work_by(None);
    work_log::append(
        paths,
        &repo,
        WorkKind::CycleKeep,
        WorkObject::Cycle {
            cycle: record.id.clone(),
            n: 0,
        },
        detail,
        &by,
    )?;
    if json {
        print_ok(
            "cycle keep",
            &KeepPayload {
                id: record.id,
                note,
            },
        );
    } else {
        println!("asked the keeper to tend cycle {}", record.id);
    }
    Ok(())
}

/// The brief as the record keeps it: relative to the project root. An
/// absolute path inside the checkout is made relative; any other path is
/// passed on as given, for the record to accept or refuse.
pub(crate) fn brief_path(repo: &Path, brief: &str) -> String {
    let path = Path::new(brief);
    if path.is_absolute() {
        let root = tugcore::pathform::resolve_to_claude_form(repo);
        let given = tugcore::pathform::resolve_to_claude_form(path);
        if let Ok(rel) = given.strip_prefix(&root) {
            return rel.to_string_lossy().into_owned();
        }
    }
    brief.to_string()
}

#[derive(Serialize)]
struct EntryPayload {
    id: String,
    n: u32,
}

fn run_add_entry(
    paths: &Paths,
    id: &str,
    brief: &str,
    waits: Vec<String>,
    from: Vec<String>,
    note: Option<String>,
    json: bool,
) -> Result<(), AppError> {
    let repo = repo()?;
    let (numbers, records) = split_waits(paths, &repo, waits)?;
    let n = cycle::add_entry(
        paths,
        &repo,
        id,
        NewEntry {
            brief: brief_path(&repo, brief),
            waits: numbers,
            from,
            note,
            ..NewEntry::default()
        },
    )?;
    if !records.is_empty() {
        waits::add_waits(paths, &repo, id, n, &records)?;
    }
    if json {
        print_ok(
            "cycle add-entry",
            EntryPayload {
                id: id.to_string(),
                n,
            },
        );
    } else {
        println!("{n}");
    }
    Ok(())
}

#[derive(Serialize)]
struct SketchPayload {
    id: String,
    sketch: String,
    letter: String,
}

#[derive(Serialize)]
struct FromPayload {
    id: String,
    n: u32,
    from: Vec<String>,
}

fn run_add_from(
    paths: &Paths,
    id: &str,
    n: u32,
    letters: Vec<String>,
    json: bool,
) -> Result<(), AppError> {
    let repo = repo()?;
    let from = cycle::add_from(paths, &repo, id, n, letters)?;
    if json {
        print_ok(
            "cycle add-from",
            FromPayload {
                id: id.to_string(),
                n,
                from,
            },
        );
    } else {
        println!("{}", from.join(","));
    }
    Ok(())
}

/// `cycle propose`: state that a sketch is a want of its own, for the user
/// to confirm or decline.
fn run_propose(
    paths: &Paths,
    id: &str,
    letter: &str,
    reason: &str,
    json: bool,
) -> Result<(), AppError> {
    let repo = repo()?;
    let by = crate::session_identity::work_by(None);
    let proposed = cycle::propose_want(paths, &repo, id, letter, reason, &by)?;
    if json {
        print_ok("cycle propose", &proposed);
    } else {
        println!(
            "proposed sketch {} as a want of its own; it follows {} until the user confirms",
            proposed.letter, proposed.follows
        );
    }
    Ok(())
}

fn run_add_sketch(
    paths: &Paths,
    id: &str,
    sketch: &str,
    brief: Option<&str>,
    json: bool,
) -> Result<(), AppError> {
    let repo = repo()?;
    let brief = brief.map(|b| brief_path(&repo, b));
    let letter = cycle::add_sketch(paths, &repo, id, sketch, brief.as_deref())?;
    if json {
        print_ok(
            "cycle add-sketch",
            SketchPayload {
                id: id.to_string(),
                sketch: sketch.to_string(),
                letter,
            },
        );
    } else {
        println!("{letter}");
    }
    Ok(())
}

#[derive(Serialize)]
struct AttachPayload {
    id: String,
    n: u32,
    arc: CycleArc,
}

fn run_attach(paths: &Paths, id: &str, n: u32, arc: &str, json: bool) -> Result<(), AppError> {
    let repo = repo()?;
    let link = cycle::attach(paths, &repo, id, n, arc)?;
    if json {
        print_ok(
            "cycle attach",
            AttachPayload {
                id: id.to_string(),
                n,
                arc: link,
            },
        );
    } else {
        println!("{n}  {}", link.name);
    }
    Ok(())
}

#[derive(Serialize)]
struct DropPayload {
    id: String,
    #[serde(flatten)]
    item: DroppedItem,
    /// The entries left waiting on the dropped entry, which no landing will
    /// ever free.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    stranded: Vec<u32>,
}

fn run_drop(paths: &Paths, id: &str, item: &str, json: bool) -> Result<(), AppError> {
    let repo = repo()?;
    let item = cycle::drop_item(paths, &repo, id, item)?;
    let stranded = match &item {
        DroppedItem::Entry(n) => stranded_by(paths, id, *n),
        DroppedItem::Sketch(_) => Vec::new(),
    };
    if json {
        print_ok(
            "cycle drop",
            DropPayload {
                id: id.to_string(),
                item,
                stranded,
            },
        );
    } else {
        match item {
            DroppedItem::Entry(n) => {
                println!("{n}  dropped");
                for m in stranded {
                    println!(
                        "{m}  still waits on {n}, which will never land: tugtool cycle wait {id} {m} {n} --remove"
                    );
                }
            }
            DroppedItem::Sketch(letter) => println!("{letter}  dropped"),
        }
    }
    Ok(())
}

/// The entries of cycle `id` that are not settled and still wait on entry
/// `n`, read after `n` was dropped: each stays waiting until the wait is
/// taken off.
fn stranded_by(paths: &Paths, id: &str, n: u32) -> Vec<u32> {
    let Some((_, record)) = cycle::find_cycle(paths, id).into_iter().next() else {
        return Vec::new();
    };
    cycle::view_cycle(paths, &record)
        .entries
        .iter()
        .filter(|e| e.open_waits.contains(&n) && !e.state.is_settled())
        .map(|e| e.entry.n)
        .collect()
}

#[derive(Serialize)]
struct DropAllPayload {
    id: String,
    #[serde(flatten)]
    done: cycle::ClosedCycle,
}

/// `cycle drop --all`: drop what is left on a cycle, and print each item
/// dropped and then how the cycle reads. A cycle with nothing to drop prints
/// only that last line.
fn run_drop_all(paths: &Paths, id: &str, json: bool) -> Result<(), AppError> {
    let repo = repo()?;
    let done = cycle::close_cycle(paths, &repo, id)?;
    if json {
        print_ok(
            "cycle drop",
            DropAllPayload {
                id: id.to_string(),
                done,
            },
        );
    } else {
        for item in &done.dropped {
            match item {
                DroppedItem::Entry(n) => println!("{n}  dropped"),
                DroppedItem::Sketch(letter) => println!("{letter}  dropped"),
            }
        }
        println!("{id}  {}", if done.closed { "closed" } else { "open" });
    }
    Ok(())
}

/// `cycle shelve` and `cycle unshelve`: set or clear the cycle's shelved
/// mark, and print how the cycle now reads.
fn run_shelve(paths: &Paths, id: &str, shelve: bool, json: bool) -> Result<(), AppError> {
    let repo = repo()?;
    let done = if shelve {
        cycle::shelve_cycle(paths, &repo, id)?
    } else {
        cycle::unshelve_cycle(paths, &repo, id)?
    };
    if json {
        let command = if shelve {
            "cycle shelve"
        } else {
            "cycle unshelve"
        };
        print_ok(command, done);
    } else {
        let reads = if done.shelved.is_some() {
            "shelved"
        } else {
            "in view"
        };
        println!("{id}  {reads}");
    }
    Ok(())
}

/// `cycle complete` and `cycle uncomplete`: set or clear the cycle's move to
/// Completed, and print how the cycle now reads.
fn run_complete(paths: &Paths, id: &str, complete: bool, json: bool) -> Result<(), AppError> {
    let repo = repo()?;
    let done = if complete {
        cycle::complete_cycle(paths, &repo, id)?
    } else {
        cycle::uncomplete_cycle(paths, &repo, id)?
    };
    if json {
        let command = if complete {
            "cycle complete"
        } else {
            "cycle uncomplete"
        };
        print_ok(command, done);
    } else {
        println!("{id}  {}", if done.closed { "closed" } else { "open" });
    }
    Ok(())
}

#[derive(Serialize)]
struct GroupPayload {
    id: String,
    group: Option<String>,
    changed: Vec<u32>,
}

/// `cycle group`: set or clear the group of entries, and print each entry
/// whose group changed.
fn run_group(
    paths: &Paths,
    id: &str,
    entries: &[u32],
    label: Option<&str>,
    json: bool,
) -> Result<(), AppError> {
    let repo = repo()?;
    let changed = cycle::set_group(paths, &repo, id, entries, label)?;
    let group = label.map(|g| g.trim().to_string());
    if json {
        print_ok(
            "cycle group",
            GroupPayload {
                id: id.to_string(),
                group,
                changed,
            },
        );
        return Ok(());
    }
    if changed.is_empty() {
        println!("{id}  no group changed");
    }
    for n in changed {
        match &group {
            Some(g) => println!("{n}  group {g}"),
            None => println!("{n}  group cleared"),
        }
    }
    Ok(())
}

#[derive(Serialize)]
struct StatementPayload {
    arcs: Vec<StatedArc>,
    warnings: Vec<String>,
}

/// `cycle statement`: parse a spec and check it against the disk. It
/// writes nothing and appends nothing, so it can be run on any draft.
fn run_statement(paths: &Paths, source: &str, json: bool) -> Result<(), AppError> {
    let text = if source == "-" {
        let mut text = String::new();
        std::io::Read::read_to_string(&mut std::io::stdin(), &mut text)
            .map_err(|e| AppError::Exit1("failed", format!("cannot read stdin: {e}")))?;
        text
    } else {
        std::fs::read_to_string(source)
            .map_err(|e| AppError::Exit1("failed", format!("cannot read {source}: {e}")))?
    };
    // The refusal is the check's answer, so it is printed as the answer is,
    // with no `error:` before it. A brief another arc already holds refuses
    // the statement the same way a malformed one is refused, since the reader
    // would write nothing for it either.
    let refuse = |e: String| -> AppError {
        let refused = AppError::Exit2(
            "invalid_statement",
            format!("not a valid arc statement: {e}"),
        );
        if json {
            return refused;
        }
        println!("{}", refused.message());
        AppError::Reported(2)
    };
    let (parsed, mut warnings) =
        statement::parse_fence(&statement::spec_text(&text)).map_err(refuse)?;
    let repo = repo()?;
    statement::held(
        paths,
        &repo,
        &parsed,
        &crate::session_identity::work_by(None),
    )
    .map_err(refuse)?;
    warnings.extend(statement::check(paths, &repo, &parsed));
    if json {
        print_ok(
            "cycle statement",
            StatementPayload {
                arcs: parsed.arcs,
                warnings,
            },
        );
    } else {
        let n = parsed.arcs.len();
        println!("ok: {n} {}", if n == 1 { "arc" } else { "arcs" });
        for warning in &warnings {
            println!("warning: {warning}");
        }
    }
    Ok(())
}

/// `cycle stated`: every statement record of this checkout.
fn run_stated(paths: &Paths, json: bool) -> Result<(), AppError> {
    let repo = repo()?;
    let records = statement::statements(paths, &repo);
    if json {
        print_ok("cycle stated", records);
        return Ok(());
    }
    for record in &records {
        let turn = record
            .turn
            .map(|t| format!("  turn {t}"))
            .unwrap_or_default();
        println!("{}{turn}", record.session);
        for arc in &record.arcs {
            match (&arc.cycle, arc.n) {
                (Some(cycle), Some(n)) => println!("  {}  {cycle} {n}", arc.name),
                _ => println!("  {}  held", arc.name),
            }
        }
    }
    Ok(())
}

/// One row of `cycle list`.
#[derive(Serialize)]
struct ListRow {
    id: String,
    name: String,
    updated: String,
    landed: usize,
    total: usize,
    /// How many entries are stubs, counted beside `total`.
    stubs: usize,
    /// How many questions are open, and how many checklist items are settled
    /// out of how many, counted beside `total` too.
    questions: usize,
    checked: usize,
    items: usize,
    #[serde(skip)]
    beside: String,
    /// Whether every entry is settled and no sketch pending, moved to
    /// Completed or not.
    finished: bool,
    closed: bool,
    /// When the cycle was shelved, while it is.
    #[serde(skip_serializing_if = "Option::is_none")]
    shelved: Option<String>,
}

fn run_list(paths: &Paths, all: bool, json: bool) -> Result<(), AppError> {
    let repo = repo()?;
    let records = cycle::cycles(paths, &repo);
    // Every record here is this checkout's, so its log is split and what
    // lies outside its cycles is read once for all of them.
    let views = tugarc_core::waits::CycleViews::for_checkout(paths, &repo);
    let rows: Vec<ListRow> = records
        .iter()
        .map(|record| {
            let view = views.view(record);
            ListRow {
                total: view.scoped(),
                stubs: view.stubs,
                questions: view.questions,
                checked: view.checked,
                items: view.items,
                beside: beside(&view),
                landed: view.landed,
                finished: view.finished,
                closed: view.closed,
                shelved: view.shelved,
                id: view.id,
                name: view.name,
                updated: view.updated,
            }
        })
        .filter(|row| all || (!row.closed && row.shelved.is_none()))
        .collect();
    if json {
        print_ok("cycle list", rows);
        return Ok(());
    }
    for row in &rows {
        let closed = if row.closed { "  closed" } else { "" };
        let shelved = if row.shelved.is_some() {
            "  shelved"
        } else {
            ""
        };
        println!(
            "{}  {}/{}{}  {}{closed}{shelved}",
            row.id, row.landed, row.total, row.beside, row.name
        );
    }
    Ok(())
}

fn run_show(paths: &Paths, id: &str, json: bool) -> ExitCode {
    let mut found = cycle::find_cycle(paths, id);
    if found.is_empty() {
        let absent = AppError::Exit3("cycle_absent", format!("no cycle {id} is on this machine"));
        if json {
            crate::output::print_error("cycle show", &absent);
        } else {
            eprintln!("absent");
        }
        return ExitCode::from(EXIT_ABSENT);
    }
    if found.len() > 1 {
        let projects: Vec<String> = found.iter().map(|(_, r)| r.project_dir.clone()).collect();
        return AppError::Exit1(
            "cycle_ambiguous",
            format!(
                "cycle {id} is in more than one checkout: {}",
                projects.join(", ")
            ),
        )
        .report("cycle show", json);
    }
    let (_, record) = found.remove(0);
    let view = cycle::view_cycle(paths, &record);
    if json {
        print_ok("cycle show", &view);
    } else {
        print!("{}", render(&view));
    }
    ExitCode::SUCCESS
}

#[derive(Serialize)]
struct CheckPayload {
    clean: bool,
    breaks: Vec<ChainBreak>,
    /// Live arcs no cycle's entry carries.
    unattached: Vec<UnattachedArc>,
    /// Brief records whose path lies under an arc worktree.
    strays: Vec<StrayBrief>,
    /// The sketches `--repair` made followers on this run.
    repaired: Vec<LineageRepair>,
}

/// `cycle check`: every cycle on the machine that breaks the chain, every
/// live arc on no cycle, and every brief recorded under a worktree path with
/// the command that repairs it. Exits 1 when there is any, so the verb is a check
/// a script can branch on. With `repair`, each sketch that stands alone
/// unconfirmed is made a follower first, and the check reads what is left.
fn run_check(paths: &Paths, repair: bool, json: bool) -> ExitCode {
    let repaired = if repair {
        match cycle::repair_lineage(paths) {
            Ok(repaired) => repaired,
            Err(e) => return AppError::from(e).report("cycle check", json),
        }
    } else {
        Vec::new()
    };
    let breaks = cycle::check_cycles(paths);
    let unattached = cycle::unattached_arcs(paths);
    let strays = tugarc_core::brief::stray_briefs(paths);
    let clean = breaks.is_empty() && unattached.is_empty() && strays.is_empty();
    if json {
        print_ok(
            "cycle check",
            CheckPayload {
                clean,
                breaks,
                unattached,
                strays,
                repaired,
            },
        );
    } else {
        for r in &repaired {
            println!(
                "{}  {}  sketch {} now follows {}",
                r.id, r.name, r.letter, r.follows
            );
        }
        if clean {
            println!(
                "every cycle on this machine is whole, every live arc is on one, and every brief has its own path"
            );
        }
        for b in &breaks {
            println!("{}  {}  {}", b.id, b.name, b.project_dir);
            for problem in &b.problems {
                println!("  {problem}");
            }
        }
        for u in &unattached {
            println!("arc {}  {}  is on no cycle", u.arc, u.project_dir);
        }
        for s in &strays {
            let held = match &s.twin {
                Some(twin) => format!(", which brief {twin} holds"),
                None => String::new(),
            };
            println!(
                "brief {}  {}  is recorded at {}, not {}{held}: {}",
                s.id, s.project_dir, s.path, s.real_path, s.repair
            );
        }
    }
    if clean {
        ExitCode::SUCCESS
    } else {
        ExitCode::from(1)
    }
}

fn state_word(state: EntryState) -> &'static str {
    match state {
        EntryState::Joined => "joined",
        EntryState::Done => "done",
        EntryState::Running => "running",
        EntryState::Dropped => "dropped",
        EntryState::Stub => "stub",
        EntryState::Waiting => "waiting",
        EntryState::Ready => "ready",
    }
}

/// What stands beside a cycle's landed count, each part after a comma.
fn beside(view: &CycleView) -> String {
    view.beside()
        .iter()
        .map(|part| format!(", {part}"))
        .collect()
}

/// The plain-text form of `cycle show`.
///
/// The head counts scoped work, `landed/total`, and the open questions, the
/// items checked and the stubs beside it rather than in it.
fn render(view: &CycleView) -> String {
    let mut out = format!(
        "{}  {}  {}{}{}\n",
        view.id,
        view.name,
        view.count_text(),
        if view.closed {
            "  closed"
        } else if view.finished {
            ", finished"
        } else {
            ""
        },
        if view.shelved.is_some() {
            "  shelved"
        } else {
            ""
        }
    );
    for s in &view.sketches {
        let dropped = if s.dropped.is_some() { "  dropped" } else { "" };
        let follows = match &s.follows {
            Some(letter) => format!("  follows {letter}"),
            None => String::new(),
        };
        out.push_str(&format!(
            "  {}  sketch {}{dropped}{follows}\n",
            s.letter, s.id
        ));
    }
    for e in &view.entries {
        // A stub has no brief: it names the brief that promised
        // it, and what was promised.
        // A spike or a checklist names its own record.
        let brief = match (&e.entry.stub, &e.entry.work) {
            (Some(p), _) => format!("promised by {}: {}", p.brief, p.text),
            (None, Some(work)) => crate::work_entry::words(work, e.record.as_ref()),
            (None, None) => match &e.entry.project {
                Some(project) => format!("{}  in {project}", e.entry.brief),
                None => e.entry.brief.clone(),
            },
        };
        let state = match e.entry.work {
            Some(EntryWork::Spike { .. }) if e.state == EntryState::Done => "answered",
            Some(EntryWork::Checklist { .. }) if e.state == EntryState::Done => "settled",
            _ => state_word(e.state),
        };
        let mut line = format!("  {}  {:<7}  {brief}", e.entry.n, state);
        if let Some(arc) = &e.entry.arc {
            line.push_str(&format!("  arc {}", arc.name));
            if let Some(project) = arc
                .project
                .as_ref()
                .filter(|p| e.entry.project.as_ref() != Some(*p))
            {
                line.push_str(&format!("  in {project}"));
            }
            if let Some(sha) = &e.joined_as {
                line.push_str(&format!("  as {sha}"));
            }
        }
        if let Some(group) = &e.entry.group {
            line.push_str(&format!("  group {group}"));
        }
        let waits = wait_words(&e.entry);
        if !waits.is_empty() {
            line.push_str(&format!("  waits {}", waits.join(",")));
        }
        if !e.entry.from.is_empty() {
            line.push_str(&format!("  from {}", e.entry.from.join(",")));
        }
        if let Some(note) = &e.entry.note {
            line.push_str(&format!("  — {note}"));
        }
        out.push_str(&line);
        out.push('\n');
        for n in &e.suggested {
            if let Some(work) = &e.entry.work {
                out.push_str(&crate::work_entry::suggestion(&view.id, work.id(), *n));
            }
        }
        for stage in &e.stages {
            out.push_str(&format!(
                "       {} session {}\n",
                stage.stage.as_str(),
                stage.session_id
            ));
        }
    }
    if let Some(stale) = &view.stale {
        let landed: Vec<String> = stale.landed.iter().map(u32::to_string).collect();
        out.push_str(&format!(
            "  stale: {} landed since the briefs ahead last changed\n",
            landed.join(",")
        ));
    }
    let from = view.acts.len().saturating_sub(5);
    for act in &view.acts[from..] {
        let date = act.at.get(..10).unwrap_or(&act.at);
        out.push_str(&format!("  {date}  {}\n", act.what));
    }
    if let Some(run) = &view.last_run {
        let at = run.at.get(..16).unwrap_or(&run.at).replace('T', " ");
        let said = match run.outcome.as_str() {
            "ran" => format!("ran, {} of {} changes applied", run.applied, run.returned),
            "failed" => format!(
                "failed: {}",
                run.error.as_deref().unwrap_or("no reason was given")
            ),
            "off" => "did not run: the keeper is off".to_string(),
            other => other.to_string(),
        };
        out.push_str(&format!("  last keeper run {at}: {said}\n"));
        for r in &run.rejected {
            out.push_str(&format!("    {} {}: {}\n", r.how, r.change, r.reason));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn show_prints_the_last_keeper_run_and_every_change_it_turned_away() {
        let record: tugarc_core::cycle::CycleRecord = serde_json::from_value(serde_json::json!({
            "id": "3f9a1c2e",
            "name": "Run",
            "created": "2026-11-28T00:00:00Z",
            "updated": "2026-11-28T00:00:00Z",
            "project_dir": "/p",
            "last_run": {
                "at": "2026-11-28T10:15:30Z",
                "outcome": "ran",
                "returned": 3,
                "applied": 1,
                "rejected": [
                    {"change": "pin", "how": "dropped", "reason": "cites a turn it was not shown"},
                    {"change": "adopt", "how": "refused", "reason": "entry 2 was stated by a list"}
                ]
            }
        }))
        .unwrap();
        let text = render(&tugarc_core::cycle::view_cycle_in("", &record));
        assert!(
            text.contains("  last keeper run 2026-11-28 10:15: ran, 1 of 3 changes applied\n"),
            "{text}"
        );
        assert!(
            text.contains("    dropped pin: cites a turn it was not shown\n"),
            "{text}"
        );
        assert!(
            text.contains("    refused adopt: entry 2 was stated by a list\n"),
            "{text}"
        );

        let mut failed = record.clone();
        failed.last_run = Some(tugarc_core::keeper::KeeperRun {
            extra: Default::default(),
            at: "2026-11-28T11:00:00Z".into(),
            outcome: "failed".into(),
            error: Some("the model could not be asked".into()),
            returned: 0,
            applied: 0,
            rejected: Vec::new(),
        });
        let text = render(&tugarc_core::cycle::view_cycle_in("", &failed));
        assert!(
            text.contains("failed: the model could not be asked"),
            "{text}"
        );
    }
}
