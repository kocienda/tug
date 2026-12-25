//! `tugtool work open`: every open item of the checkout, in the order the
//! waits give, each with what it is blocked on, and under the list what the
//! reading doubts ([`tugarc_core::open_work`]).

use std::process::ExitCode;

use tugarc_core::open_work::{OpenWork, open_work};
use tugcore::instance::Paths;

use crate::changes::AppError;
use crate::cli::WorkCommands;
use crate::output::print_ok;

pub fn dispatch(cmd: WorkCommands, json: bool) -> ExitCode {
    let paths = Paths::from_env();
    let (command, result) = match cmd {
        WorkCommands::Open => ("work open", run_open(&paths, json)),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => e.report(command, json),
    }
}

fn run_open(paths: &Paths, json: bool) -> Result<(), AppError> {
    let repo = tugtool_core::find_repo_root()
        .map_err(|e| AppError::Exit1("not_a_repository", e.to_string()))?;
    let dir = crate::brief::briefs_dir()?;
    let work = open_work(paths, &repo, &dir);
    if json {
        print_ok("work open", work);
        return Ok(());
    }
    print!("{}", render(&work));
    Ok(())
}

/// The text form: one line per item, its blockers indented under it, and the
/// doubts after a blank line.
fn render(work: &OpenWork) -> String {
    let mut out = String::new();
    if work.items.is_empty() {
        out.push_str("Nothing is open.\n");
    }
    let label_w = work
        .items
        .iter()
        .map(|i| i.label().len())
        .max()
        .unwrap_or(0);
    let state_w = work.items.iter().map(|i| i.state.len()).max().unwrap_or(0);
    for item in &work.items {
        let mut line = format!(
            "{:label_w$}  {:state_w$}  {}",
            item.label(),
            item.state,
            item.what
        );
        if let Some(arc) = item.arc.as_deref().filter(|a| *a != item.what) {
            line.push_str(&format!("  arc {arc}"));
        }
        if let Some(detail) = &item.detail {
            line.push_str(&format!("  {detail}"));
        }
        if let Some(id) = &item.record {
            line.push_str(&format!("  {} {id}", item.kind.as_str()));
        }
        if item.shelved {
            line.push_str("  shelved");
        }
        out.push_str(line.trim_end());
        out.push('\n');
        for b in &item.blocked_on {
            out.push_str(&format!("{:label_w$}    {b}\n", ""));
        }
    }
    if !work.doubts.is_empty() {
        out.push_str("\nDoubts:\n");
        for d in &work.doubts {
            out.push_str(&format!("- {}\n", d.text));
        }
    }
    out
}
