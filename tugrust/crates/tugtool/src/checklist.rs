//! `tugtool checklist`: small things to do, none of them worth a brief.
//!
//! Every writing verb is one of the record's own rules
//! ([`tugarc_core::checklist`]) under its lock, and prints the list as it
//! then stands. `record`, `find`, `list` and `place` act on this checkout;
//! the rest take an id and find it in any checkout on this machine. An item
//! is made a sketch by recording one for it: `sketch record --item`.

use std::process::ExitCode;

use serde::Serialize;
use tugarc_core::checklist::{
    self, ChecklistRecord, ItemState, NewChecklist, change_checklist, find_checklist,
};
use tugarc_core::cycle::EntryWork;
use tugarc_core::error::ArcError;
use tugcore::instance::Paths;

use crate::changes::AppError;
use crate::cli::ChecklistCommands;
use crate::output::print_ok;
use crate::work_entry::{self, On, Places};

pub fn dispatch(cmd: ChecklistCommands, json: bool) -> ExitCode {
    let paths = Paths::from_env();
    let (command, result) = run(&paths, cmd, json);
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => e.report(command, json),
    }
}

fn run(paths: &Paths, cmd: ChecklistCommands, json: bool) -> (&'static str, Result<(), AppError>) {
    let change =
        |command: &'static str,
         id: &str,
         rule: &dyn Fn(&mut ChecklistRecord, &str) -> Result<bool, ArcError>| {
            let done = held(paths, id)
                .and_then(|_| Ok(change_checklist(paths, id, rule)?))
                .map(|(record, changed)| print(paths, command, record, Some(changed), json));
            (command, done)
        };
    match cmd {
        ChecklistCommands::Record {
            name,
            item,
            ordered,
            standing,
            cycle,
            place,
        } => {
            let command = "checklist record";
            let done = (|| {
                let repo = repo()?;
                let new = NewChecklist {
                    name,
                    ordered,
                    standing,
                    items: item,
                };
                let by = crate::session_identity::work_by(None);
                let made = checklist::create_checklist(paths, &repo, &new, &by)?;
                if let Some(cycle) = cycle {
                    let work = EntryWork::Checklist {
                        id: made.id.clone(),
                    };
                    work_entry::place_new(paths, &repo, work, &cycle, place)?;
                }
                print(paths, command, made, None, json);
                Ok(())
            })();
            (command, done)
        }
        ChecklistCommands::Show { id } => {
            let command = "checklist show";
            let done = held(paths, &id).map(|r| print(paths, command, r, None, json));
            (command, done)
        }
        ChecklistCommands::Find {
            open,
            standing,
            loose,
            cycle,
            session,
        } => {
            let keep = |r: &ChecklistRecord, on: Option<&On>| {
                (!open || r.open())
                    && (!standing || r.standing)
                    && (!loose || on.is_none())
                    && cycle
                        .as_ref()
                        .is_none_or(|c| on.is_some_and(|o| o.cycle == *c))
                    && (session.is_none() || r.created_by == session)
            };
            ("checklist find", list(paths, "checklist find", keep, json))
        }
        ChecklistCommands::List => (
            "checklist list",
            list(paths, "checklist list", |_, _| true, json),
        ),
        ChecklistCommands::Place { id, cycle, place } => {
            let command = "checklist place";
            let done = (|| {
                let record = held(paths, &id)?;
                let work = EntryWork::Checklist { id };
                work_entry::place(paths, &repo()?, work, &cycle, place)?;
                print(paths, command, record, None, json);
                Ok(())
            })();
            (command, done)
        }
        ChecklistCommands::Add { id, items } => change("checklist add", &id, &|l, at| {
            for item in &items {
                l.add_item(item, at)?;
            }
            Ok(true)
        }),
        ChecklistCommands::Check { id, n } => {
            change("checklist check", &id, &|l, at| l.check(n, at))
        }
        ChecklistCommands::Drop { id, n, all: _ } => {
            change("checklist drop", &id, &|l, at| match n {
                Some(n) => l.drop_item(n, at),
                None => l.give_up(at),
            })
        }
        ChecklistCommands::PutBack { id, n } => {
            change("checklist put-back", &id, &|l, _| l.put_back(n))
        }
        ChecklistCommands::Ordered { id } => {
            change("checklist ordered", &id, &|l, _| l.set_ordered(true))
        }
        ChecklistCommands::Unordered { id } => {
            change("checklist unordered", &id, &|l, _| l.set_ordered(false))
        }
    }
}

fn repo() -> Result<std::path::PathBuf, AppError> {
    tugtool_core::find_repo_root().map_err(|e| AppError::Exit1("not_a_repository", e.to_string()))
}

/// Checklist `id`, from whichever checkout holds it.
pub(crate) fn held(paths: &Paths, id: &str) -> Result<ChecklistRecord, AppError> {
    work_entry::one("checklist", id, find_checklist(paths, id))
}

/// A checklist's item as typed, `<checklist>/<n>`.
pub(crate) fn item_of(text: &str) -> Result<(String, u32), AppError> {
    text.split_once('/')
        .and_then(|(id, n)| Some((id.trim().to_string(), n.trim().parse().ok()?)))
        .ok_or_else(|| {
            AppError::from(ArcError::Refused(format!(
                "{text} is not a checklist's item: name it as <checklist>/<n>"
            )))
        })
}

/// A list as `--json` prints it: the record, how it stands, and its entry.
#[derive(Serialize)]
struct Payload {
    #[serde(flatten)]
    record: ChecklistRecord,
    state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    entry: Option<On>,
    /// Whether the verb changed the record; absent for a verb that reads.
    #[serde(skip_serializing_if = "Option::is_none")]
    changed: Option<bool>,
}

fn print(paths: &Paths, command: &str, record: ChecklistRecord, changed: Option<bool>, json: bool) {
    let entry = Places::of(paths, &record.project_dir).on(&record.id);
    if json {
        print_ok(
            command,
            Payload {
                state: record.stands(),
                record,
                entry,
                changed,
            },
        );
    } else {
        print!("{}", render(&record, entry.as_ref()));
    }
}

fn render(l: &ChecklistRecord, on: Option<&On>) -> String {
    let (settled, total) = l.counts();
    let mut out = format!(
        "checklist {}  {}  {settled}/{total} checked  {}{}\n",
        l.id,
        l.stands(),
        l.name,
        if l.ordered { "  in order" } else { "" }
    );
    if let Some(on) = on {
        out.push_str(&work_entry::on_line(on));
    }
    for i in &l.items {
        let (mark, tail) = match i.state {
            ItemState::Open => (" ", String::new()),
            ItemState::Done => ("x", String::new()),
            ItemState::Dropped => ("-", "  dropped".to_string()),
            ItemState::Sketched => (
                ">",
                format!("  sketch {}", i.sketch.as_deref().unwrap_or_default()),
            ),
        };
        out.push_str(&format!("  [{mark}] {}  {}{tail}\n", i.n, i.text));
    }
    out
}

/// This checkout's lists that `keep` keeps, one line each:
/// `<id>  <state>  <settled>/<total>  <cycle>/<n or ->  <name>`.
fn list(
    paths: &Paths,
    command: &str,
    keep: impl Fn(&ChecklistRecord, Option<&On>) -> bool,
    json: bool,
) -> Result<(), AppError> {
    let repo = repo()?;
    let places = Places::of(paths, &repo.to_string_lossy());
    let rows: Vec<Payload> = checklist::checklists(paths, &repo)
        .into_iter()
        .map(|record| Payload {
            entry: places.on(&record.id),
            state: record.stands(),
            record,
            changed: None,
        })
        .filter(|row| keep(&row.record, row.entry.as_ref()))
        .collect();
    if json {
        print_ok(command, rows);
        return Ok(());
    }
    for row in &rows {
        let (settled, total) = row.record.counts();
        println!(
            "{}  {:<8}  {settled}/{total}  {}  {}",
            row.record.id,
            row.state,
            row.entry
                .as_ref()
                .map_or("-".to_string(), |o| format!("{}/{}", o.cycle, o.n)),
            row.record.name
        );
    }
    Ok(())
}
