//! `tugtool spike`: a question, what was tried to answer it, and the answer.
//!
//! Every writing verb is one of the record's own rules
//! ([`tugarc_core::spike_record`]) under its lock, and prints the spike as it
//! then stands. `record`, `find`, `list` and `place` act on this checkout;
//! the rest take an id and find it in any checkout on this machine.

use std::process::ExitCode;

use serde::Serialize;
use tugarc_core::cycle::EntryWork;
use tugarc_core::error::ArcError;
use tugarc_core::record_version::Extra;
use tugarc_core::spike_record::{
    self, Effect, NewOption, NewSpike, SpikeRecord, Tried, TriedAt, TriedBy, change_spike,
    find_spike,
};
use tugcore::instance::Paths;

use crate::changes::AppError;
use crate::cli::{SpikeCommands, TriedArgs};
use crate::output::print_ok;
use crate::work_entry::{self, On, Places};

pub fn dispatch(cmd: SpikeCommands, json: bool) -> ExitCode {
    let paths = Paths::from_env();
    let (command, result) = run(&paths, cmd, json);
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => e.report(command, json),
    }
}

fn run(paths: &Paths, cmd: SpikeCommands, json: bool) -> (&'static str, Result<(), AppError>) {
    let change =
        |command: &'static str,
         id: &str,
         rule: &dyn Fn(&mut SpikeRecord, &str) -> Result<bool, ArcError>| {
            let done = held(paths, id)
                .and_then(|_| Ok(change_spike(paths, id, rule)?))
                .map(|(record, changed)| print(paths, command, record, Some(changed), json));
            (command, done)
        };
    match cmd {
        SpikeCommands::Record {
            question,
            name,
            tried,
            option,
            informs,
            cycle,
            place,
        } => {
            let command = "spike record";
            let done = (|| {
                let repo = repo()?;
                let new = NewSpike {
                    name,
                    question,
                    tried: tried_of(tried)?,
                    effect: if informs {
                        Effect::Informs
                    } else {
                        Effect::Blocks
                    },
                    options: option
                        .into_iter()
                        .map(|label| NewOption {
                            label,
                            ..NewOption::default()
                        })
                        .collect(),
                    brief: None,
                };
                let by = crate::session_identity::work_by(None);
                let made = spike_record::create_spike(paths, &repo, &new, &by)?;
                if let Some(cycle) = cycle {
                    let work = EntryWork::Spike {
                        id: made.id.clone(),
                    };
                    work_entry::place_new(paths, &repo, work, &cycle, place)?;
                }
                print(paths, command, made, None, json);
                Ok(())
            })();
            (command, done)
        }
        SpikeCommands::Show { id } => {
            let command = "spike show";
            let done = held(paths, &id).map(|r| print(paths, command, r, None, json));
            (command, done)
        }
        SpikeCommands::Find {
            open,
            loose,
            cycle,
            session,
        } => {
            let keep = |r: &SpikeRecord, on: Option<&On>| {
                (!open || r.open())
                    && (!loose || on.is_none())
                    && cycle
                        .as_ref()
                        .is_none_or(|c| on.is_some_and(|o| o.cycle == *c))
                    && (session.is_none() || r.created_by == session)
            };
            ("spike find", list(paths, "spike find", keep, json))
        }
        SpikeCommands::List => ("spike list", list(paths, "spike list", |_, _| true, json)),
        SpikeCommands::Place { id, cycle, place } => {
            let command = "spike place";
            let done = (|| {
                let record = held(paths, &id)?;
                let work = EntryWork::Spike { id };
                work_entry::place(paths, &repo()?, work, &cycle, place)?;
                print(paths, command, record, None, json);
                Ok(())
            })();
            (command, done)
        }
        SpikeCommands::Tried { id, tried } => match tried_of(tried) {
            Ok(Some(tried)) => change("spike tried", &id, &|s, _| s.set_tried(tried.clone())),
            Ok(None) => (
                "spike tried",
                Err(refused("say what was tried, with --mockup or --code")),
            ),
            Err(e) => ("spike tried", Err(e)),
        },
        SpikeCommands::Option {
            id,
            label,
            found,
            drops,
        } => {
            let new = NewOption {
                label,
                found,
                drops,
            };
            change("spike option", &id, &|s, _| {
                s.add_option(&new).map(|_| true)
            })
        }
        SpikeCommands::Found {
            id,
            option,
            finding,
        } => change("spike found", &id, &|s, _| {
            s.record_finding(option, &finding)
        }),
        SpikeCommands::Drops {
            id,
            option,
            entries,
        } => change("spike drops", &id, &|s, _| {
            s.suggest_drops(option, &entries)
        }),
        SpikeCommands::Take { address, session } => {
            let command = "spike take";
            let done = (|| {
                let id = addressed(paths, &address)?;
                let record = held(paths, &id)?;
                let by = crate::session_identity::resolve_soft(session.as_deref())
                    .ok_or_else(|| refused("no session: pass --session or set TUG_SESSION_ID"))?;
                // A private session is named on no record.
                if by.private == Some(true) {
                    eprintln!("this session is private, so it is not marked as running this");
                    print(paths, command, record, Some(false), json);
                    return Ok(());
                }
                let (record, changed) =
                    change_spike(paths, &id, |s, at| s.take(&by.session_id, at))?;
                print(paths, command, record, Some(changed), json);
                Ok(())
            })();
            (command, done)
        }
        SpikeCommands::Lean { id, option, why } => {
            change("spike lean", &id, &|s, at| s.lean_to(option, &why, at))
        }
        SpikeCommands::Choose { id, option } => {
            change("spike choose", &id, &|s, at| s.choose(option, at))
        }
        SpikeCommands::Keep { id, entry } => change("spike keep", &id, &|s, _| s.keep(entry)),
        SpikeCommands::AskAgain { id } => change("spike ask-again", &id, &|s, _| s.ask_again()),
        SpikeCommands::Blocks { id } => {
            change("spike blocks", &id, &|s, _| s.set_effect(Effect::Blocks))
        }
        SpikeCommands::Informs { id } => {
            change("spike informs", &id, &|s, _| s.set_effect(Effect::Informs))
        }
        SpikeCommands::Drop { id } => change("spike drop", &id, &|s, at| s.give_up(at)),
    }
}

fn repo() -> Result<std::path::PathBuf, AppError> {
    tugtool_core::find_repo_root().map_err(|e| AppError::Exit1("not_a_repository", e.to_string()))
}

fn refused(why: &str) -> AppError {
    AppError::from(ArcError::Refused(why.to_string()))
}

/// The id of the spike `address` names: that id, or an entry of a cycle as
/// `<cycle>/<n>`.
fn addressed(paths: &Paths, address: &str) -> Result<String, AppError> {
    let Some((cycle, n)) = address.trim().rsplit_once('/') else {
        return Ok(address.trim().to_string());
    };
    let n: u32 = n.trim().parse().map_err(|_| {
        refused(&format!(
            "`{address}` is not an entry's address: write `<cycle>/<n>`"
        ))
    })?;
    let record = work_entry::one("cycle", cycle, tugarc_core::cycle::find_cycle(paths, cycle))?;
    let entry = record
        .entries
        .iter()
        .find(|e| e.n == n)
        .ok_or_else(|| refused(&format!("cycle {cycle} has no entry {n}")))?;
    match &entry.work {
        Some(EntryWork::Spike { id }) => Ok(id.clone()),
        _ => Err(refused(&format!(
            "entry {n} of cycle {cycle} is not a spike"
        ))),
    }
}

/// Spike `id`, from whichever checkout holds it.
fn held(paths: &Paths, id: &str) -> Result<SpikeRecord, AppError> {
    work_entry::one("spike", id, find_spike(paths, id))
}

/// What was tried, when anything was said of it.
fn tried_of(args: TriedArgs) -> Result<Option<Tried>, AppError> {
    let at = (args.file.map(TriedAt::File))
        .or(args.commit.map(TriedAt::Commit))
        .or(args.session.map(TriedAt::Session));
    let (by, name) = match (args.mockup, args.code) {
        (Some(name), _) => (TriedBy::Mockup, name),
        (None, Some(name)) => (TriedBy::Code, name),
        (None, None) if at.is_some() => {
            return Err(refused(
                "say what was tried, with --mockup or --code, beside where it is",
            ));
        }
        (None, None) => return Ok(None),
    };
    Ok(Some(Tried {
        by,
        name,
        at,
        extra: Extra::new(),
    }))
}

/// A spike as `--json` prints it: the record, how it stands, and its entry.
#[derive(Serialize)]
struct Payload {
    #[serde(flatten)]
    record: SpikeRecord,
    state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    entry: Option<On>,
    /// Whether the verb changed the record; absent for a verb that reads.
    #[serde(skip_serializing_if = "Option::is_none")]
    changed: Option<bool>,
}

fn print(paths: &Paths, command: &str, record: SpikeRecord, changed: Option<bool>, json: bool) {
    let entry = Places::of(paths, &record.project_dir).on(&record.id);
    if json {
        print_ok(
            command,
            Payload {
                state: record.standing(),
                record,
                entry,
                changed,
            },
        );
    } else {
        print!("{}", render(&record, entry.as_ref()));
    }
}

fn render(s: &SpikeRecord, on: Option<&On>) -> String {
    let mut out = format!(
        "spike {}  {}  {}  {}\n",
        s.id,
        s.standing(),
        s.effect.as_str(),
        s.title()
    );
    if s.name.is_some() {
        out.push_str(&format!("  asks: {}\n", s.question));
    }
    if let Some(on) = on {
        out.push_str(&work_entry::on_line(on));
    }
    if let Some(brief) = &s.brief {
        out.push_str(&format!("  written up in {brief}\n"));
    }
    if let Some(t) = &s.tried {
        let by = match t.by {
            TriedBy::Mockup => "a mockup",
            TriedBy::Code => "code",
        };
        let at = match &t.at {
            None => String::new(),
            Some(TriedAt::File(f)) => format!(", in {f}"),
            Some(TriedAt::Commit(c)) => format!(", in commit {c}"),
            Some(TriedAt::Session(id)) => format!(", in session {id}"),
        };
        out.push_str(&format!("  tried by {by}: {}{at}\n", t.name));
    }
    let chosen = s.answer.as_ref().map(|a| a.option);
    for o in &s.options {
        let mark = if chosen == Some(o.n) { "*" } else { " " };
        out.push_str(&format!("  {mark} {}  {}", o.n, o.label));
        if let Some(found) = &o.found {
            out.push_str(&format!("  — {found}"));
        }
        if !o.drops.is_empty() {
            let drops: Vec<String> = o.drops.iter().map(u32::to_string).collect();
            out.push_str(&format!("  would drop {}", drops.join(",")));
        }
        out.push('\n');
    }
    if s.open() {
        if let Some(taken) = &s.taken {
            out.push_str(&format!("  taken up by session {}\n", taken.session));
        }
        if let Some(lean) = &s.lean {
            out.push_str(&format!("  leans to {}: {}\n", lean.option, lean.why));
        }
    }
    if let Some(on) = on {
        for n in &on.suggested {
            out.push_str(&work_entry::suggestion(&on.cycle, &s.id, *n));
        }
    }
    out
}

/// This checkout's spikes that `keep` keeps, one line each:
/// `<id>  <state>  <effect>  <cycle>/<n or ->  <title>`.
fn list(
    paths: &Paths,
    command: &str,
    keep: impl Fn(&SpikeRecord, Option<&On>) -> bool,
    json: bool,
) -> Result<(), AppError> {
    let repo = repo()?;
    let places = Places::of(paths, &repo.to_string_lossy());
    let rows: Vec<Payload> = spike_record::spikes(paths, &repo)
        .into_iter()
        .map(|record| Payload {
            entry: places.on(&record.id),
            state: record.standing(),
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
        println!(
            "{}  {:<8}  {:<7}  {}  {}",
            row.record.id,
            row.state,
            row.record.effect.as_str(),
            row.entry
                .as_ref()
                .map_or("-".to_string(), |o| format!("{}/{}", o.cycle, o.n)),
            row.record.title()
        );
    }
    Ok(())
}
