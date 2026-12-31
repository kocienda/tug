//! tugtool — the unified Tug developer CLI (changes & commits, arcs, host plumbing).

mod apptest;
mod arc;
mod arc_turn;
mod brief;
mod burse;
mod changes;
mod chart;
mod checklist;
mod cli;
mod commands;
mod cycle;
mod deck;
mod draft;
mod folio;
mod host;
mod openai;
mod output;
mod plan;
mod report;
mod report_unit;
mod run_parsers;
mod runners;
mod session;
mod session_identity;
mod sketch;
mod spike;
mod splash;
mod test_ledger_cli;
mod test_run;
mod work;
mod work_entry;

use std::process::ExitCode;

use cli::Commands;

fn main() -> ExitCode {
    let cli = cli::parse();
    let json = cli.json;
    let quiet = cli.quiet;

    match cli.command {
        None => {
            // No subcommand — show the splash screen.
            if !quiet {
                splash::show_splash();
                println!("Use --help for usage information");
            }
            ExitCode::SUCCESS
        }

        // Changes & commits — the git surface (tugchanges_core).
        Some(Commands::Changes {
            session,
            project,
            all,
            diff,
        }) => changes::finish(
            "changes",
            json,
            changes::run_changes(session, project, all, diff, json),
        ),
        Some(Commands::Preflight {
            session,
            project,
            log_limit,
        }) => changes::finish(
            "preflight",
            json,
            changes::run_preflight(session, project, log_limit, json),
        ),
        Some(Commands::Commit {
            message,
            session,
            project,
            paths,
            all,
            include_unattributed,
            leave_unattributed,
            tree,
            hunks,
            unstage,
        }) => changes::finish(
            "commit",
            json,
            changes::run_commit(
                message,
                session,
                project,
                paths,
                all,
                include_unattributed,
                leave_unattributed,
                tree,
                hunks,
                unstage,
                json,
            ),
        ),
        Some(Commands::Claim {
            paths,
            session,
            project,
        }) => changes::finish(
            "claim",
            json,
            changes::run_claim(paths, session, project, json),
        ),
        Some(Commands::Disclaim {
            paths,
            session,
            project,
        }) => changes::finish(
            "disclaim",
            json,
            changes::run_disclaim(paths, session, project, json),
        ),
        Some(Commands::Log {
            limit,
            range,
            days,
            path,
            chart,
        }) => changes::finish(
            "log",
            json,
            changes::run_log(limit, range, days, path, chart, json),
        ),
        Some(Commands::Diff {
            range,
            staged,
            session,
            project,
        }) => changes::finish(
            "diff",
            json,
            changes::run_diff(range, staged, session, project, json),
        ),
        Some(Commands::Draft(cmd)) => {
            let (command, result) = match cmd {
                cli::DraftCommands::Set {
                    owner,
                    project,
                    message,
                    include,
                    exclude,
                    port,
                    instance,
                } => (
                    "draft set",
                    draft::run_set(
                        owner, project, message, include, exclude, port, instance, json,
                    ),
                ),
                cli::DraftCommands::Show { owner, project } => {
                    ("draft show", draft::run_show(owner, project, json))
                }
                cli::DraftCommands::Clear {
                    owner,
                    project,
                    port,
                    instance,
                } => (
                    "draft clear",
                    draft::run_clear(owner, project, port, instance, json),
                ),
            };
            changes::finish(command, json, result)
        }

        // File lifecycle verbs — receipts are the attribution surface.
        Some(Commands::File(cmd)) => changes::finish(
            commands::file::command_name(&cmd),
            json,
            commands::run_file(cmd),
        ),

        // Arcs (tugarc_core) and host plumbing (command modules).
        Some(Commands::Arc(cmd)) => arc::dispatch(cmd, json, quiet),
        Some(Commands::Plan(cmd)) => plan::dispatch(cmd, json),
        Some(Commands::Brief(cmd)) => brief::dispatch(cmd, json),
        Some(Commands::Host(cmd)) => host::dispatch(cmd, json, quiet),

        // The running deck — what is moving in the page, and what it costs.
        Some(Commands::Deck(cmd)) => deck::dispatch(cmd, json),

        // The wheel's door: rotate this card at the turn's end.
        Some(Commands::Session(cmd)) => session::dispatch(cmd, json),

        // A sketch's record: keep a version, or read one back by id.
        Some(Commands::Sketch(cmd)) => sketch::dispatch(cmd, json),

        // A spike's record: a question, what was tried, and its answer.
        Some(Commands::Spike(cmd)) => spike::dispatch(cmd, json),

        // A checklist's record: its items, checked, dropped or put back.
        Some(Commands::Checklist(cmd)) => checklist::dispatch(cmd, json),

        // A cycle's record: related arcs, briefs and sketches, written and read.
        Some(Commands::Cycle(cmd)) => cycle::dispatch(cmd, json),

        // Sign in with ChatGPT, and the account's models, from the terminal.
        Some(Commands::Openai(cmd)) => openai::dispatch(cmd, json),

        // Every open item of the checkout, in wait order, with its doubts.
        Some(Commands::Work(cmd)) => work::dispatch(cmd, json),

        // The plugin's hooks, answered from the binary.
        Some(Commands::Hook(cmd)) => {
            let command = match &cmd {
                commands::HookCommands::PreToolUse => "hook pre-tool-use",
                commands::HookCommands::Approves => "hook approves",
            };
            changes::finish(command, json, commands::run_hook(cmd))
        }

        // The app-test results ledger.
        Some(Commands::Apptest(cmd)) => {
            let (command, result) = match cmd {
                cli::ApptestCommands::Record => ("apptest record", apptest::run_record()),
                cli::ApptestCommands::History { root, files, chart } => (
                    "apptest history",
                    apptest::run_history(root, files, chart, json),
                ),
                cli::ApptestCommands::Reach { command } => match command {
                    cli::ReachCommands::Record => {
                        ("apptest reach record", apptest::run_reach_record())
                    }
                    cli::ReachCommands::Show { root, files } => {
                        ("apptest reach show", apptest::run_reach_show(root, files))
                    }
                },
            };
            changes::finish(command, json, result)
        }

        // A standalone chart file.
        Some(Commands::Chart(cli::ChartCommands::Render {
            spec,
            out,
            theme,
            width,
        })) => changes::finish(
            "chart render",
            json,
            chart::run_render(&spec, &out, &theme, width, json),
        ),

        // A folio sheet, as an SVG and a PNG.
        Some(Commands::Folio(cli::FolioCommands::Render { sheet, out, scale })) => changes::finish(
            "folio render",
            json,
            folio::run_render(&sheet, &out, scale, json),
        ),

        // A well-known chart of this project.
        Some(Commands::Chart(cli::ChartCommands::List)) => {
            changes::finish("chart list", json, chart::run_list(json))
        }
        Some(Commands::Chart(cli::ChartCommands::Forms { kind })) => {
            changes::finish("chart forms", json, chart::run_forms(kind.as_deref(), json))
        }
        Some(Commands::Chart(cli::ChartCommands::Recipe(argv))) => chart::run_recipe(argv, json),

        // The unit-test results ledger.
        Some(Commands::Test(cmd)) => {
            let command = match &cmd {
                cli::TestCommands::Record { .. } => "test record",
                cli::TestCommands::Run { .. } => "test run",
                cli::TestCommands::Last { .. } => "test last",
            };
            let result = match cmd {
                cli::TestCommands::Record {
                    suite,
                    junit,
                    root,
                    exit_code,
                    started_at,
                    command,
                } => {
                    test_ledger_cli::run_record(suite, junit, root, exit_code, started_at, command)
                }
                cli::TestCommands::Run {
                    suite,
                    kind,
                    junit,
                    label,
                    needles,
                    item,
                    total,
                    stream,
                    unit,
                    cores,
                    command,
                } => test_run::run(test_run::RunArgs {
                    suite,
                    kind,
                    junit,
                    label,
                    needles,
                    item,
                    total,
                    stream,
                    unit_word: unit,
                    cores,
                    command,
                }),
                cli::TestCommands::Last {
                    failures,
                    suite,
                    call,
                    root,
                    chart,
                } => test_ledger_cli::run_last(failures, suite, call, root, chart, json),
            };
            changes::finish(command, json, result)
        }

        // The runners the hook wraps, and the config's refusal when it has one.
        Some(Commands::Report(cli::ReportCommands::Runners)) => {
            changes::finish("report runners", json, runners::run_runners(json))
        }

        // The hook's rewrite of one command on stdin. A filter, exits 0.
        Some(Commands::Report(cli::ReportCommands::Rewrite { cwd, call })) => {
            use std::io::{Read, Write};
            let mut command = String::new();
            let _ = std::io::stdin().read_to_string(&mut command);
            let rewritten = commands::hook::rewrite_command(
                &command,
                Some(&cwd),
                call.as_deref(),
                &commands::hook::hook_binary(),
                &runners::for_cwd(Some(&cwd)),
            )
            .unwrap_or(command);
            let mut out = std::io::stdout();
            let _ = out.write_all(rewritten.as_bytes());
            let _ = out.flush();
            ExitCode::SUCCESS
        }

        // The record of long calls that reported nothing. A reader, exits 0.
        Some(Commands::Report(cli::ReportCommands::Gaps)) => {
            report::run_report_gaps(json);
            ExitCode::SUCCESS
        }

        // A wait on a condition or a growing size, reporting each round.
        Some(Commands::Report(cli::ReportCommands::Wait {
            label,
            until,
            watch,
            expect,
            every,
            for_secs,
            needles,
        })) => ExitCode::from(report::run_wait(report::WaitArgs {
            label,
            until,
            watch,
            expect,
            every,
            limit: for_secs,
            needles,
        })),
        Some(Commands::Report(cli::ReportCommands::Phase {
            label,
            n,
            name,
            of,
            needles,
        })) => {
            report::run_phase(&label, n, name.as_deref(), &of, needles);
            ExitCode::SUCCESS
        }

        // One counter of a loop inside loops moves. Telemetry: silent, always 0.
        Some(Commands::Report(cli::ReportCommands::Level {
            label,
            level,
            n,
            total,
            name,
            failed,
            title,
            finished,
            needles,
        })) => {
            let level = match (level, n, total) {
                (Some(level), Some(n), Some(total)) => Some(report::LevelMove {
                    name: level,
                    n,
                    total,
                    item: name,
                    failed,
                    title,
                }),
                _ => None,
            };
            report::run_level(label, level, finished, needles);
            ExitCode::SUCCESS
        }

        // One item of a run moves. Telemetry: silent, always 0.
        Some(Commands::Report(cli::ReportCommands::Unit(call))) => {
            report_unit::run_unit(call.into_call());
            ExitCode::SUCCESS
        }

        // A running command's bare count. Telemetry: silent, always 0.
        Some(Commands::Report(cli::ReportCommands::Count {
            label,
            done,
            total,
            failures,
            unit,
            jobs,
            units_json,
            needles,
            finished,
            text,
        })) => {
            // Read before anything else, so a pipe feeding the units is
            // drained even when there is no session to report to.
            let units = units_json.as_deref().and_then(report::read_units);
            report::run_count(report::RunReport {
                label,
                text,
                done,
                total,
                failures,
                unit,
                jobs,
                units,
                needles,
                nests: false,
                finished,
                // Each count is a call of its own, so it has no run to name:
                // tugcast keys it by its label.
                run_id: None,
                limit_ms: None,
                level: None,
                shape: None,
                wait: None,
            });
            ExitCode::SUCCESS
        }
    }
}

#[cfg(test)]
mod tests {
    use clap::CommandFactory;

    #[test]
    fn verify_cli() {
        crate::cli::Cli::command().debug_assert();
    }
}
