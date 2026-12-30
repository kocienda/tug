//! Arcs — worktree-isolated work units (`tugtool arc …`). A thin shell over
//! [`tugarc_core::ops`]: parse arguments, read commit round-metadata from stdin,
//! call the typed library API, and format the outcome as `--json` (the shared
//! envelope) or a plain human read-out.

use std::io::{self, IsTerminal, Read};
use std::path::Path;
use std::process::ExitCode;
use tugcore::instance::Paths;

use serde::Serialize;

use tugarc_core::{
    ArcError, ArcRecord, ArcRoundMeta, JoinOptions, MarkStage, ReplayOutcome, ops, replay,
};

use crate::arc_turn::{self, StepMove};
use crate::changes::AppError;
use crate::cli::{ArcCommands, StepAction};
use crate::output::{print_ok, print_receipt};
use crate::report::{PhaseRun, now_ms, post_report};

/// Dispatch an `arc` subcommand, mapping its error to an exit code: an engine
/// failure by [`exit_code_for`], a failure of this shell's own exit 1.
pub fn dispatch(cmd: ArcCommands, json: bool, quiet: bool) -> ExitCode {
    let command = command_name(&cmd);
    if let Some(refusal) = git_preflight(&cmd) {
        return AppError::Exit1("git_unavailable", refusal).report(command, json);
    }
    // Every instance path this verb touches, resolved once at the edge: the
    // engine below reads no environment.
    let paths = &Paths::from_env();
    let result: Result<(), AppError> = match cmd {
        ArcCommands::Create {
            name,
            description,
            carry,
            base,
        } => run_create(
            paths,
            &name,
            description,
            carry,
            base.as_deref(),
            json,
            quiet,
        ),
        ArcCommands::Commit { name, message } => run_commit(paths, &name, &message, json, quiet),
        ArcCommands::Join {
            name,
            resolve: true,
            ..
        } => Err(AppError::Exit3(
            "arc_refused",
            format!(
                "The join no longer resolves conflicts. Replay arc '{name}' onto its base with `tugtool arc replay {name}` and resolve what conflicts in its worktree, or let its audit do it on its card; then join it."
            ),
        )),
        ArcCommands::Join {
            name,
            message,
            strategy,
            preview,
            continue_join,
            unaudited,
            resolve: _,
            break_lease: _,
        } => run_join(
            paths,
            &name,
            JoinOptions {
                strategy: strategy.into(),
                message,
                preview,
                continue_join,
                origin: Some("cli".to_string()),
                // The CLI runs inside the session it belongs to, so its own
                // `TUG_SESSION_ID` is the answer, read here at the edge.
                session_id: crate::session_identity::trailer_session_id(),
                caller_cwd: std::env::current_dir().ok(),
                unaudited,
            },
            json,
            quiet,
        ),
        ArcCommands::Replay { name, cont, abort } => {
            return run_replay(
                paths,
                &name,
                ReplayMode::from_flags(cont, abort),
                json,
                quiet,
            );
        }
        ArcCommands::ResolveBase { name } => return run_resolve_base(paths, &name, json, quiet),
        ArcCommands::Verify {
            name,
            base,
            head,
            fresh,
        } => {
            return run_verify(paths, &name, base, head, fresh, json, quiet);
        }
        ArcCommands::Undo { name, list } => {
            return run_undo(paths, name.as_deref(), list, json, quiet);
        }
        ArcCommands::Redo { name, list } => {
            return run_redo(paths, name.as_deref(), list, json, quiet);
        }
        ArcCommands::Discard { name, .. } => run_discard(paths, &name, json, quiet),
        ArcCommands::DeleteDocuments { name } => run_delete_documents(paths, &name, json, quiet),
        ArcCommands::Config => run_config(json, quiet),
        ArcCommands::List => run_list(paths, json, quiet),
        ArcCommands::Show {
            name,
            created,
            document,
            project,
        } => run_show(
            paths,
            &ShowArgs {
                name: &name,
                created: created.as_deref(),
                document: document.as_deref(),
                project: project.as_deref(),
            },
            json,
            quiet,
        ),
        ArcCommands::Status { name } => run_status(paths, &name, json, quiet),
        ArcCommands::Doctor { name, repair } => run_doctor(paths, &name, repair, json, quiet),
        ArcCommands::Step { name, action } => run_step(paths, &name, action, json, quiet),
        ArcCommands::Mark { name, stage, note } => {
            run_mark(paths, &name, stage.into(), note, json, quiet)
        }
        ArcCommands::Run {
            name,
            project,
            session,
        } => run_arc_run(paths, &name, project, session, json, quiet),
        ArcCommands::Documents { name, ensure, bind } => {
            run_documents(&name, ensure, bind, json, quiet)
        }
        ArcCommands::Record { name, project } => run_arc_report(paths, &name, project, json, quiet),
        ArcCommands::Bind {
            name,
            project,
            session,
            dry_run,
        } => {
            if dry_run {
                run_bind_dry_run(&name, session.as_deref(), json, quiet)
            } else {
                run_bind(&name, project, session.as_deref(), json, quiet)
            }
        }
        ArcCommands::Stop {
            name,
            project,
            session,
        } => run_arc_stop(&name, project, session.as_deref(), json, quiet),
        ArcCommands::Ask {
            name,
            question,
            choices,
            does,
            recommend,
            found,
            guessed,
            tried,
            project,
            session,
        } => run_arc_ask(
            paths,
            AskArgs {
                name: &name,
                question: &question,
                choices: &choices,
                does: &does,
                recommend: recommend.as_deref(),
                found: &found,
                guessed: &guessed,
                tried: tried.as_deref(),
                project,
                session: session.as_deref(),
            },
            json,
            quiet,
        ),
        ArcCommands::Answer {
            name,
            answer,
            project,
            session,
        } => run_arc_answer(&name, &answer, project, session.as_deref(), json, quiet),
        ArcCommands::KeepStopped {
            name,
            project,
            session,
        } => run_arc_keep_stopped(&name, project, session.as_deref(), json, quiet),
        ArcCommands::Unbind { project, session } => {
            run_unbind(project, session.as_deref(), json, quiet)
        }
    };

    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => e.report(command, json),
    }
}

/// The name an `arc` verb's envelope carries in `command` — the same string
/// its success envelope does, so a caller reads one field for either outcome.
fn command_name(cmd: &ArcCommands) -> &'static str {
    match cmd {
        ArcCommands::Create { .. } => "arc create",
        ArcCommands::Commit { .. } => "arc commit",
        ArcCommands::Join { .. } => "arc join",
        ArcCommands::Replay { .. } => "arc replay",
        ArcCommands::ResolveBase { .. } => "arc resolve-base",
        ArcCommands::Verify { .. } => "arc verify",
        ArcCommands::Undo { .. } => "arc undo",
        ArcCommands::Redo { .. } => "arc redo",
        ArcCommands::Discard { .. } => "arc discard",
        ArcCommands::DeleteDocuments { .. } => "arc delete-documents",
        ArcCommands::Config => "arc config",
        ArcCommands::List => "arc list",
        ArcCommands::Show { .. } => "arc show",
        ArcCommands::Status { .. } => "arc status",
        ArcCommands::Doctor { .. } => "arc doctor",
        ArcCommands::Step { .. } => "arc step",
        ArcCommands::Mark { .. } => "arc mark",
        ArcCommands::Run { .. } => "arc run",
        ArcCommands::Documents { .. } => "arc documents",
        ArcCommands::Record { .. } => "arc record",
        ArcCommands::Bind { .. } => "arc bind",
        ArcCommands::Stop { .. } => "arc stop",
        ArcCommands::Ask { .. } => "arc ask",
        ArcCommands::Answer { .. } => "arc answer",
        ArcCommands::KeepStopped { .. } => "arc keep-stopped",
        ArcCommands::Unbind { .. } => "arc unbind",
    }
}

/// The exit code an engine failure leaves `tugtool arc` with — the one table.
///
/// It follows the convention the rest of tugtool keeps: 2 is input the verb
/// cannot resolve (a name the validator refuses, an arc that is not there), 3
/// is the engine declining with a reason (a join's blockers, its conflicts, a
/// refusal sentence), and 1 is something failing underneath (git, the
/// filesystem). A script reads which of the three it was without parsing the
/// sentence.
pub fn exit_code_for(e: &ArcError) -> u8 {
    match e {
        ArcError::InvalidName(_) | ArcError::NotFound { .. } => 2,
        ArcError::Blocked(_) | ArcError::Conflicted(_) | ArcError::Refused(_) => 3,
        ArcError::Git { .. } | ArcError::Io { .. } => 1,
    }
}

impl From<ArcError> for AppError {
    fn from(e: ArcError) -> Self {
        let code = match &e {
            ArcError::InvalidName(_) => "arc_invalid_name",
            ArcError::NotFound { .. } => "arc_not_found",
            ArcError::Blocked(_) => "arc_blocked",
            ArcError::Conflicted(_) => "arc_conflicted",
            ArcError::Refused(_) => "arc_refused",
            ArcError::Git { .. } if e.is_index_locked() => "git_index_locked",
            ArcError::Git { .. } if e.is_lock_held() => "git_lock_held",
            ArcError::Git { .. } => "git_failed",
            ArcError::Io { .. } => "io_failed",
        };
        let message = e.to_string();
        match exit_code_for(&e) {
            2 => AppError::Exit2(code, message),
            3 => AppError::Exit3(code, message),
            _ => AppError::Exit1(code, message),
        }
    }
}

/// Report an engine failure from a verb that owns its exit code, and return
/// the code [`exit_code_for`] gives it.
fn engine_failed(command: &str, json: bool, e: ArcError) -> ExitCode {
    AppError::from(e).report(command, json)
}

/// The repository a verb that owns its exit code acts on, or that verb's
/// report of why there is none.
fn repo_or_report(command: &str, json: bool) -> Result<std::path::PathBuf, ExitCode> {
    tugtool_core::find_repo_root()
        .map_err(|e| AppError::Exit1("not_a_repository", e.to_string()).report(command, json))
}

/// The repository the verb acts on, resolved once from the cwd — the CLI's
/// one cwd read; everything below takes the root as a fact. A cwd outside
/// any repository is the caller standing in the wrong place, which the verb
/// declines in `find_repo_root`'s own words.
fn arc_repo_root() -> Result<std::path::PathBuf, ArcError> {
    tugtool_core::find_repo_root().map_err(|e| ArcError::Refused(e.to_string()))
}

/// Refuse an arc verb the machine's git cannot carry out, by name and up front.
///
/// An arc *is* a git branch plus a worktree, so without a usable git every verb
/// below either fails partway through a worktree operation or, worse, half
/// succeeds. The failure the user then sees is phrased as whatever internal
/// step reached for git first, which tells them nothing. Saying it here costs
/// one `git --version` and answers the question at the door.
///
/// The two verbs that pass are the two that genuinely never touch git:
/// `arc config` reads the project's declared commands, and `arc documents`
/// reports paths under `.tug/arcs/`. Both still work on a machine that cannot
/// run an arc, and refusing them would be refusing to explain the situation.
///
/// The probe is the same one the wizard's row and the shades' notice use, in
/// the same order — resolve `git` on `PATH` first, and only a resolution that
/// lands on Apple's shim consults `xcode-select`, which is what keeps a machine
/// with no developer tools from being shown Apple's install dialog by a bare
/// `git --version`. See `tugcore::host_tools`.
fn git_preflight(cmd: &ArcCommands) -> Option<String> {
    if matches!(cmd, ArcCommands::Config | ArcCommands::Documents { .. }) {
        return None;
    }
    tugcore::host_tools::refusal(&tugcore::host_tools::probe())
}

fn run_create(
    paths: &Paths,
    name: &str,
    description: Option<String>,
    carry: bool,
    base: Option<&str>,
    json: bool,
    quiet: bool,
) -> Result<(), AppError> {
    let repo = arc_repo_root()?;
    let data = ops::create_in(paths, &repo, name, description, carry, base)?;
    let claim = claim_arc(name);
    // The worktree exists either way, and the receipt says so. What did not
    // happen is the record of who is working it — and that is the half a
    // stderr warning on an exit-0 run used to swallow.
    let verdict = claim_verdict(claim.refusal(name));
    if json {
        return print_receipt("arc create", merge_claim(&data, &claim)?, verdict);
    } else if !quiet {
        if data.created {
            println!("Created arc '{}'", data.name);
        } else {
            println!("Arc '{}' already exists (active)", data.name);
        }
        println!("  Worktree: {}", data.worktree);
        println!("  Branch: {}", data.branch);
        println!("  Base: {}", data.base_branch);
        print_base_census(&data);
    }
    verdict
}

/// A refused claim fails the verb that made it, under `claim_refused`.
fn claim_verdict(refusal: Option<String>) -> Result<(), AppError> {
    match refusal {
        Some(message) => Err(AppError::Exit1("claim_refused", message)),
        None => Ok(()),
    }
}

/// Fold a claim's verdict into a verb's own outcome document.
///
/// The claim is a second thing the verb did, so it belongs in the one object
/// the verb prints rather than in a sentence on another stream. A script that
/// reads `claimed` never has to infer it from an exit code, and the exit code
/// is not the only place a refusal shows.
fn merge_claim<T: serde::Serialize>(data: &T, claim: &Claim) -> Result<serde_json::Value, String> {
    let mut value = serde_json::to_value(data).map_err(|e| format!("cannot serialize: {e}"))?;
    let (Some(object), Some(extra)) = (value.as_object_mut(), claim.as_json().as_object().cloned())
    else {
        return Ok(value);
    };
    for (key, entry) in extra {
        object.insert(key, entry);
    }
    Ok(value)
}

/// Fold the background jobs a step close ended into the step outcome the verb
/// prints (Spec S03).
///
/// Added here rather than on `StepOutcome`, which is `tugarc-core`'s: the jobs
/// are not a fact about the ledger row, they are a fact about the running
/// session the close reported to — the same reason `claim` is merged in rather
/// than carried on the outcome.
///
/// `None` — no instance, an instance older than the field, a card that is not
/// an arc stage — adds nothing, so a script reading the key learns from its
/// absence that nobody answered. An empty list is a real answer and is printed.
fn merge_jobs_ended(value: &mut serde_json::Value, jobs: Option<&[String]>) {
    let (Some(object), Some(jobs)) = (value.as_object_mut(), jobs) else {
        return;
    };
    object.insert("jobs_ended".to_string(), serde_json::json!(jobs));
}

/// The text receipt for one `arc step` move, as lines.
///
/// Factored out of `run_step` so what a stage actually reads is testable: the
/// directive is the enforcement of the turn boundary in words, and the jobs
/// line is the one sentence saying the close ended work that was running. A
/// printer that can only be exercised by running the verb is a printer whose
/// wording drifts.
///
/// **The directive comes last.** Tool output is the freshest instruction a
/// model reads before choosing its next act, so the sentence telling it to end
/// the turn is the sentence nearest that choice; the jobs line is a fact about
/// what just happened and sits above it. Off an arc there is no directive at
/// all — a person at a terminal needs no marching orders — and the jobs line
/// cannot arise there either, because the server omits the field.
fn step_receipt_lines(
    data: &ops::StepOutcome,
    mv: StepMove,
    under_arc: bool,
    jobs_ended: Option<&[String]>,
) -> Vec<String> {
    let mut lines = Vec::new();
    let through = match data.through {
        Some(through) => format!(" (run through {through})"),
        None => String::new(),
    };
    lines.push(format!(
        "Step {}/{} of {} is {}{through}",
        data.step, data.total, data.plan, data.status
    ));
    if let Some(commit) = &data.commit {
        lines.push(format!("Commit: {commit}"));
    }
    if let Some(jobs) = jobs_ended.filter(|jobs| !jobs.is_empty()) {
        let (count, were) = if jobs.len() == 1 {
            ("1 background job".to_string(), "was")
        } else {
            (format!("{} background jobs", jobs.len()), "were")
        };
        lines.push(format!(
            "Ended {count} that {were} still running: {}",
            jobs.join(", ")
        ));
    }
    if under_arc {
        lines.push(arc_turn::step_directive(data.step, mv, data.through));
    }
    lines
}

/// What create leaves behind on the base checkout ([P05]). Reported, never
/// acted on: taking the work is the explicit `--carry` gesture, and the default
/// is to take nothing.
fn print_base_census(data: &ops::CreateOutcome) {
    if let Some(branch) = data.off_base.as_deref() {
        println!(
            "  warning: the base checkout is on '{branch}', not '{}' — \
             the join will refuse until it is back on the base branch",
            data.base_branch
        );
    }
    if data.base_dirt.is_empty() {
        return;
    }
    let carried = data.base_dirt.iter().filter(|d| d.carried).count();
    let left = data.base_dirt.len() - carried;
    if carried > 0 {
        println!("  Carried {carried} uncommitted path(s) into the worktree:");
        for entry in data.base_dirt.iter().filter(|d| d.carried) {
            let note = if entry.deleted { " (deleted)" } else { "" };
            println!("    {} [{}]{note}", entry.path, entry.state);
        }
    }
    if left > 0 {
        println!("  Base checkout holds {left} uncommitted path(s), left untouched:");
        for entry in data.base_dirt.iter().filter(|d| !d.carried) {
            let note = if entry.deleted { " (deleted)" } else { "" };
            println!("    {} [{}]{note}", entry.path, entry.state);
        }
    }
}

fn run_commit(
    paths: &Paths,
    name: &str,
    message: &str,
    json: bool,
    quiet: bool,
) -> Result<(), AppError> {
    // Round metadata arrives on stdin (the one datum git lacks: the verbatim
    // instruction). A terminal stdin means none was piped.
    let round_meta: Option<ArcRoundMeta> = if !io::stdin().is_terminal() {
        let mut buf = String::new();
        io::stdin()
            .read_to_string(&mut buf)
            .map_err(|e| format!("failed to read stdin: {}", e))?;
        if buf.trim().is_empty() {
            None
        } else {
            Some(
                serde_json::from_str(&buf)
                    .map_err(|e| format!("failed to parse round metadata JSON: {}", e))?,
            )
        }
    } else {
        None
    };

    let repo = arc_repo_root()?;
    let data = ops::commit_in(
        paths,
        &repo,
        name,
        message,
        round_meta,
        crate::session_identity::trailer_session_id().as_deref(),
    )?;
    // Deliberately no `claim_arc` here. A round is the plainest statement
    // that this session is working this arc, but the claim costs an HTTP walk
    // over every live instance, and `commit` is the one arc verb that runs on
    // every round and from inside a Shell-route turn — paying that per round,
    // in front of the user, to re-assert a fact `create` and `step start`
    // already recorded is a cost with no reader.
    if json {
        print_ok("arc commit", &data);
    } else if !quiet {
        if data.committed {
            println!("Committed changes to arc '{}'", name);
            if let Some(hash) = &data.commit_hash {
                println!("  Commit: {}", hash);
            }
        } else {
            println!("No changes to commit for arc '{}'", name);
        }
    }
    Ok(())
}

/// The arc's owner key and the repo it lives in, resolved for a landing.
///
/// Called **before** the verb runs, always. `join`/`discard` end in
/// `git branch -D`, which deletes `branch.tugarc/<name>.tugid` with the
/// branch — a key read afterwards is the legacy form and names none of the
/// id-keyed rows the `arc_gone` sweep must reach ([L23], [P05], Risk R02).
fn capture_owner_key(repo: &std::path::Path, name: &str) -> String {
    tugarc_core::ops::arc_owner_key(repo, name)
}

/// A readiness refusal at a terminal names the door that lands anyway. The
/// card's press refuses with the bare sentence; a person at the CLI is the
/// one caller who may decide to land an arc its audit does not cover.
fn name_the_hand_door(error: ArcError, name: &str) -> ArcError {
    match error {
        ArcError::Blocked(mut blockers) => {
            for blocker in blockers.iter_mut().filter(|b| b.kind == "not-ready") {
                blocker.detail.push_str(&format!(
                    " To land it anyway: tugtool arc join {name} --unaudited"
                ));
            }
            ArcError::Blocked(blockers)
        }
        other => other,
    }
}

fn run_join(
    paths: &Paths,
    name: &str,
    opts: JoinOptions,
    json: bool,
    quiet: bool,
) -> Result<(), AppError> {
    let repo = arc_repo_root()?;
    let previewing = opts.preview;
    let captured = (!previewing).then(|| capture_owner_key(&repo, name));
    // Every instance is told the arc is gone at the first beat that says it
    // has ended: after the integrate, before the teardown that ends in the
    // `joined` line ([`ops::join_beat_ends_the_arc`]). Told only once the
    // verb returned, a card stayed bound for the whole teardown, in which a
    // runner could seat a stage on it for an arc that was going.
    let told = std::cell::Cell::new(false);
    let data = ops::join_in_with_progress(paths, &repo, name, opts, |beat, status| {
        if let Some(owner_key) = captured.as_deref()
            && ops::join_beat_ends_the_arc(beat, status)
            && !told.replace(true)
        {
            broadcast_arc_gone(&repo, owner_key, ArcGone::Joined);
        }
    })
    .map_err(|e| name_the_hand_door(e, name))?;
    // Only a real join that landed tore the arc down, and one that landed
    // without passing an ending beat is still told, after the fact.
    if !data.previewed
        && data.conflicts.is_empty()
        && !told.get()
        && let Some(owner_key) = captured
    {
        broadcast_arc_gone(&repo, &owner_key, ArcGone::Joined);
    }
    // A real (non-preview) join that hit conflicts is a refusal exit for
    // scripts — the code an engine `Conflicted` carries.
    let verdict = if !data.previewed && !data.conflicts.is_empty() {
        Err(AppError::Exit3(
            "arc_conflicted",
            format!(
                "join conflicts in {} file(s); working tree restored",
                data.conflicts.len()
            ),
        ))
    } else {
        Ok(())
    };
    if json {
        return print_receipt("arc join", &data, verdict);
    } else if !quiet {
        if data.previewed {
            if data.conflicts.is_empty() {
                println!(
                    "Preview: arc '{}' joins cleanly into '{}'.",
                    data.name, data.base_branch
                );
            } else {
                println!(
                    "Preview: joining arc '{}' into '{}' conflicts in {} file(s):",
                    data.name,
                    data.base_branch,
                    data.conflicts.len()
                );
                for path in &data.conflicts {
                    println!("  {}", path);
                }
            }
            if !data.blockers.is_empty() {
                println!("Blocked:");
                for blocker in &data.blockers {
                    println!("  {} — {}", blocker.kind, blocker.detail);
                }
            }
        } else if data.conflicts.is_empty() {
            println!(
                "Joined arc '{}' to branch '{}'",
                data.name, data.base_branch
            );
            if let Some(hash) = &data.commit_hash {
                println!("  Commit: {}", hash);
            }
            for warning in &data.warnings {
                println!("  Warning: {}", warning);
            }
        } else {
            println!(
                "Join aborted: arc '{}' conflicts with '{}' in {} file(s) (working tree restored):",
                data.name,
                data.base_branch,
                data.conflicts.len()
            );
            for path in &data.conflicts {
                println!("  {}", path);
            }
        }
    }
    verdict
}

fn run_discard(paths: &Paths, name: &str, json: bool, quiet: bool) -> Result<(), AppError> {
    // Captured before the teardown, for the reason `capture_owner_key` states.
    let repo = arc_repo_root()?;
    let owner_key = capture_owner_key(&repo, name);
    let by = crate::session_identity::work_by(None);
    let data = ops::discard_in_by(paths, &repo, name, Some("cli"), &by)?;
    broadcast_arc_gone(&repo, &owner_key, ArcGone::Discarded);
    if json {
        print_ok("arc discard", &data);
    } else if !quiet {
        println!("Discarded arc '{}'", data.name);
        if let Some(dir) = data.documents_kept.as_deref() {
            println!(
                "  Documents kept at {dir} — tugtool arc run {} reopens on them",
                data.name
            );
        }
        if !data.work_restored.is_empty() {
            println!(
                "  Uncommitted work returned to the base checkout: {}",
                data.work_restored.join(", ")
            );
        }
        for warning in &data.warnings {
            println!("  Warning: {}", warning);
        }
    }
    Ok(())
}

/// `arc delete-documents <name>` — archive the paperwork, remove it, and say
/// where it was kept.
///
/// No `broadcast_arc_gone`: nothing about the arc's git state or its record
/// changed, and a row that was drawn off the documents stops being drawn
/// because the documents stopped existing. The scan recomputes on its own.
fn run_delete_documents(
    paths: &Paths,
    name: &str,
    json: bool,
    quiet: bool,
) -> Result<(), AppError> {
    let repo = arc_repo_root()?;
    let data = ops::delete_documents_in(paths, &repo, name)?;
    if json {
        print_ok("arc delete-documents", &data);
    } else if !quiet {
        match data.removed.as_deref() {
            Some(dir) => {
                println!("Deleted the documents for arc '{}' at {dir}", data.name);
                if !data.files.is_empty() {
                    println!("  Removed: {}", data.files.join(", "));
                }
                if let Some(archive) = data.archived.as_deref() {
                    println!("  archived to {archive}");
                }
                println!(
                    "  `tugtool arc show {} --document <kind>` reads them back.",
                    data.name
                );
            }
            None => println!("Arc '{}' has no documents directory", data.name),
        }
    }
    Ok(())
}

fn run_status(paths: &Paths, name: &str, json: bool, quiet: bool) -> Result<(), AppError> {
    let repo = arc_repo_root()?;
    ops::reconcile_branches(paths, &repo, &mut Vec::new());
    let data = ops::status_in(paths, &repo, name)?;
    // **What the wheel is waiting for**, asked only when the answer will be
    // printed and there is a seat to ask about. `--quiet` must not pay an HTTP
    // walk over every live instance for a line it will not print, and an
    // unbound arc has no wait by construction — nobody can be waiting on a
    // seat that does not exist.
    //
    // No `project_dir` and no repo-root lookup: the board's key is the seat,
    // which is what keeps status answerable from inside the arc's own worktree
    // as well as from the base checkout ([P02]).
    //
    // Every failure prints nothing. An instance older than this op answers
    // `unknown op 'arc_waiting'`, and a status verb that refused over that
    // would break on a mixed install for the sake of one advisory line.
    let waiting = match data.bound_session.as_deref() {
        Some(session) if json || !quiet => post_instance_api(
            "/api/arc",
            "reading what the wheel is waiting for",
            serde_json::json!({"op": "arc_waiting", "tug_session_id": session}),
        )
        .ok()
        .and_then(|value| value.get("waiting").cloned())
        .filter(|waiting| !waiting.is_null()),
        _ => None,
    };
    if json {
        let mut value =
            serde_json::to_value(&data).map_err(|e| format!("cannot serialize: {e}"))?;
        if let (Some(object), Some(waiting)) = (value.as_object_mut(), waiting) {
            object.insert("waiting".to_string(), waiting);
        }
        print_ok("arc status", value)
    } else if !quiet {
        for line in status_lines(&data, waiting.as_ref()) {
            println!("{line}");
        }
    }
    Ok(())
}

/// The text `arc status` prints, as lines.
///
/// Factored out so the one line that depends on a live instance answering —
/// `Waiting:` — is testable without one. `waiting` is the `WaitFact` the server
/// published, and `None` covers every way there is nothing to say: nobody is
/// waiting, no instance answered, or the instance is older than the op.
fn status_lines(data: &ops::ArcStatus, waiting: Option<&serde_json::Value>) -> Vec<String> {
    let mut lines = vec![
        format!("Arc: {}", data.name),
        format!("Id: {}", data.id),
        format!("Stage: {}", data.stage),
    ];
    if let (Some(current), Some(total)) = (data.step_current, data.step_total) {
        lines.push(match &data.step_title {
            Some(title) => format!("Step: {current}/{total} — {title}"),
            None => format!("Step: {current}/{total}"),
        });
    }
    if let Some(last) = &data.last_activity {
        lines.push(format!("Last activity: {last}"));
    }
    // Immediately after `Last activity:`, because the two answer one question
    // between them: the activity line says when the arc last moved, and this
    // says why it has not moved since.
    if let Some(sentence) = waiting
        .and_then(|fact| fact.get("sentence"))
        .and_then(|s| s.as_str())
    {
        lines.push(format!("Waiting: {sentence}"));
    }
    if let Some(stage) = &data.arc_stage {
        lines.push(format!("Arc stage: {stage}"));
    }
    if let Some(stop) = &data.stopped {
        lines.push(format!("Stopped: in {} — {}", stop.stage, stop.reason));
    }
    match (&data.branch, &data.base_branch, &data.worktree) {
        (Some(branch), Some(base), Some(worktree)) => {
            lines.push(format!("Branch: {branch}"));
            lines.push(format!("Base: {base}"));
            lines.push(format!("Rounds: {}", data.rounds));
            lines.push(format!(
                "Worktree: {worktree}{}",
                if data.worktree_dirty {
                    " (uncommitted changes)"
                } else {
                    ""
                }
            ));
        }
        // An arc that is its documents and its record: the branch and the
        // worktree are made when its implement stage is seated, so there are
        // no rounds to count and no tree to report on.
        _ => {
            lines.push("Branch: none yet (made when the implement stage is seated)".to_string());
            for (label, path) in [
                ("Brief", &data.documents.brief),
                ("Plan", &data.documents.plan),
                ("Tasks", &data.documents.tasks),
            ] {
                if let Some(path) = path {
                    lines.push(format!("{label}: {path}"));
                }
            }
        }
    }
    if let Some(fit) = &data.fit {
        let head: String = fit.head.chars().take(9).collect();
        lines.push(if fit.current {
            format!("Fit: verified at {head}")
        } else {
            format!("Fit: not verified since {head}")
        });
    }
    lines.push(format!("Draft: {}", if data.draft { "yes" } else { "no" }));
    if let Some(phase) = &data.join_journal_phase {
        lines.push(format!("Landing interrupted at: {phase}"));
    }
    lines.push(match &data.bound_session {
        Some(session) => format!("Session: {session}"),
        None => "Session: none (unbound)".to_string(),
    });
    // Last, and unmissable. A status that answered from one side of a
    // disagreement is how a desync goes unnoticed for a whole run.
    if !data.disagreements.is_empty() {
        lines.push(String::new());
        lines.push(format!(
            "Records disagree ({}) — run `tugtool arc doctor {}`:",
            data.disagreements.len(),
            data.name
        ));
        for sentence in &data.disagreements {
            lines.push(format!("  - {sentence}"));
        }
    }
    lines
}

/// Compare an arc's five records and say where they disagree ([P04]).
///
/// The exit code is the finding: 0 when the records agree, 1 when they do
/// not, so a script can gate on it without parsing anything. A `--repair` run
/// that reconciles every reconcilable finding still exits 1 if something was
/// left for a person — the arc is not healthy just because the doctor did
/// what it could.
fn run_doctor(
    paths: &Paths,
    name: &str,
    repair: bool,
    json: bool,
    quiet: bool,
) -> Result<(), AppError> {
    let repo = arc_repo_root()?;
    let outcome = tugarc_core::doctor::doctor(paths, &repo, name, repair)?;

    // A repair that reconciled everything it could still reports the arc as
    // unhealthy if anything is left — the verb answers "do the records agree",
    // not "did I try".
    let verdict = if outcome.diagnosis.healthy() || (repair && outcome.left_for_a_person == 0) {
        Ok(())
    } else {
        Err(AppError::Exit1(
            "records_disagree",
            format!(
                "'{name}' has {} record disagreement(s) no automatic repair can settle",
                outcome.left_for_a_person
            ),
        ))
    };

    if json {
        // One document either way: an unhealthy arc's findings ride the
        // error envelope as its `data`.
        return print_receipt("arc doctor", &outcome, verdict);
    } else if !quiet {
        if let Some(ledger) = &outcome.diagnosis.ledger {
            println!("Ledger: {ledger}");
        }
        if outcome.diagnosis.healthy() {
            println!("The records agree.");
        } else {
            println!(
                "{} disagreement(s) between this arc's records:",
                outcome.diagnosis.findings.len()
            );
            for finding in &outcome.diagnosis.findings {
                println!("\n  [{}] {}", finding.code, finding.sentence);
                match (&finding.repair, repair) {
                    (Some(fix), false) => println!(
                        "      Repair (`--repair`): {} — {}",
                        fix.describe(),
                        fix.effect()
                    ),
                    (Some(_), true) => println!("      Repaired."),
                    (None, _) => println!("      No safe automatic repair; this one needs you."),
                }
            }
        }
        if !outcome.appended.is_empty() {
            println!("\nAppended {} arc log line(s).", outcome.appended.len());
        }
        for worktree in &outcome.made {
            println!("\nMade the seat: {worktree}");
        }
    }

    verdict
}

/// Drive one ledger row and its arc log line (Spec S02).
///
/// Every refusal — an unknown arc, an arc with no plan, a document that does
/// not parse, a row that cannot make the transition — exits non-zero by
/// [`exit_code_for`] with the plan and the row named, and leaves the plan file
/// untouched.
fn run_step(
    paths: &Paths,
    name: &str,
    action: StepAction,
    json: bool,
    quiet: bool,
) -> Result<(), AppError> {
    let mut claim = None;
    let mut jobs_ended = None;
    let mv = match &action {
        StepAction::Start { .. } => StepMove::Opened,
        StepAction::Done { .. } => StepMove::Done,
        StepAction::Withdraw { .. } => StepMove::Withdrawn,
        StepAction::Reset { .. } => StepMove::Reset,
        StepAction::Reopen { .. } => StepMove::Reopened,
    };
    let data = match action {
        StepAction::Start { step, through } => {
            let through = through.ok_or_else(|| {
                "arc step start requires --through <m>: the final step of this run's selection \
                 (the machine arms the join from it)"
                    .to_string()
            })?;
            // Opening a step is the resume path's "I am working this arc".
            // A run that picks a plan up mid-way never calls `create`, so this
            // is the only place the claim can be made for it.
            let outcome = ops::step_start_in(paths, &arc_repo_root()?, name, step, through)?;
            claim = Some(claim_arc(name));
            outcome
        }
        StepAction::Done { step, commit } => {
            ops::step_done_in(paths, &arc_repo_root()?, name, step, commit.as_deref())?
        }
        StepAction::Withdraw { step } => {
            // Withdrawing is a run act like opening a step, so it registers
            // the same claim: a run that picks a plan up mid-way to withdraw
            // one step has still taken the arc.
            let outcome = ops::step_withdraw_in(paths, &arc_repo_root()?, name, step)?;
            claim = Some(claim_arc(name));
            outcome
        }
        // Parking and reopening are run acts too, on the same grounds.
        StepAction::Reset { step, why } => {
            let outcome = ops::step_reset_in(paths, &arc_repo_root()?, name, step, why.as_deref())?;
            claim = Some(claim_arc(name));
            outcome
        }
        StepAction::Reopen { step, why } => {
            let outcome = ops::step_reopen_in(paths, &arc_repo_root()?, name, step, &why)?;
            claim = Some(claim_arc(name));
            outcome
        }
    };
    // The boundary fact the PreToolUse gate asks about, told to the server at
    // the moment it becomes true (W8 Task 2). Advisory: a report that does not
    // land leaves the gate where it was, and the arc log observer marks the
    // same fact from the record itself, one watch event later.
    if mv.closed_a_step() {
        jobs_ended = arc_turn::report_step_closed(data.step);
    }

    // The row moved either way; what may not have happened is the claim.
    let verdict = claim_verdict(claim.as_ref().and_then(|claim| claim.refusal(name)));
    if json {
        let mut value = match &claim {
            Some(claim) => merge_claim(&data, claim)?,
            None => serde_json::to_value(&data).map_err(|e| format!("cannot serialize: {e}"))?,
        };
        merge_jobs_ended(&mut value, jobs_ended.as_deref());
        return print_receipt("arc step", value, verdict);
    } else if !quiet {
        for line in step_receipt_lines(
            &data,
            mv,
            arc_turn::under_an_arc(name),
            jobs_ended.as_deref(),
        ) {
            println!("{line}");
        }
    }
    verdict
}

/// Declare a stage git cannot see ([P09]) — one arc log line, nothing else.
fn run_mark(
    paths: &Paths,
    name: &str,
    stage: MarkStage,
    note: Option<String>,
    json: bool,
    quiet: bool,
) -> Result<(), AppError> {
    let repo = arc_repo_root()?;
    let data = ops::mark_in(paths, &repo, name, stage, note.as_deref())?;
    if json {
        print_ok("arc mark", &data);
    } else if !quiet {
        println!("{} is {}", data.arc, data.stage);
        print_open_steps(&data);
    } else if !data.open_steps.is_empty() {
        // Quiet suppresses the receipt, not the disagreement.
        eprintln!(
            "warning: {} of {} ledger rows are still open ({})",
            data.open_steps.len(),
            data.total_steps,
            step_list(&data.open_steps),
        );
    }
    Ok(())
}

/// Say when a mark claims more than the ledger does.
///
/// `built` says the work is there and `audited` arms the join, so either one
/// over a table of `pending` rows is a claim about work nobody recorded doing.
/// A statement, not a refusal: marking ahead of the rows is a real gesture,
/// and the verb's job is to make the disagreement visible at the moment it is
/// made rather than at whatever reads the plan next.
fn print_open_steps(data: &ops::MarkOutcome) {
    if data.open_steps.is_empty() {
        return;
    }
    println!(
        "  warning: {} of {} ledger rows are still open — {}",
        data.open_steps.len(),
        data.total_steps,
        step_list(&data.open_steps),
    );
    println!("  The mark stands; the ledger does not say the work is finished.");
}

fn step_list(steps: &[u32]) -> String {
    steps
        .iter()
        .map(|step| format!("step {step}"))
        .collect::<Vec<_>>()
        .join(", ")
}

// --- replay ----------------------------------------------------------------

/// The exit status for a replay outcome — `0` for everything except a
/// conflict.
///
/// A **deferral** is the command declining to act and saying why: the worktree
/// was dirty, a join was in flight, a bound session was mid-turn. Its own JSON
/// reports `status: ok` / `outcome: deferred`, and nothing failed, so exiting
/// non-zero beside that made one command give two verdicts about whether
/// anything went wrong. The JSON was the truthful one.
///
/// A **conflict** is different in kind. The replay stopped mid-application and
/// the arc cannot move until a person resolves the round it named, so the
/// non-zero exit is a script's one cheap signal that work is required.
///
/// Returns `u8` rather than `ExitCode` so a test can compare it:
/// `std::process::ExitCode` implements neither `PartialEq` nor a stable
/// `Debug` (its `Debug` is the platform internal `ExitCode(unix_exit_status(0))`).
fn replay_exit_status(outcome: &ReplayOutcome) -> u8 {
    match outcome {
        ReplayOutcome::Replayed { .. }
        | ReplayOutcome::Recorded { .. }
        | ReplayOutcome::Current
        | ReplayOutcome::Deferred { .. } => 0,
        ReplayOutcome::Conflicted { .. } | ReplayOutcome::Stopped { .. } => 1,
    }
}

fn run_resolve_base(paths: &Paths, name: &str, json: bool, quiet: bool) -> ExitCode {
    const COMMAND: &str = "arc resolve-base";
    let repo = match repo_or_report(COMMAND, json) {
        Ok(r) => r,
        Err(code) => return code,
    };
    // The CLI has no attribution view — that is the running instance's — so
    // every overlap here reads as the user's own, which is the right answer
    // for a person standing in their own checkout.
    let outcome = match tugarc_core::ops::resolve_base_in(
        paths,
        &repo,
        name,
        &std::collections::BTreeMap::new(),
    ) {
        Ok(o) => o,
        Err(e) => return engine_failed(COMMAND, json, e),
    };
    if json {
        print_ok(COMMAND, &outcome);
    } else if !quiet {
        for path in &outcome.dropped {
            println!("dropped  {path}  (the arc carries these bytes)");
        }
        for path in &outcome.folded {
            println!("committed  {path}");
        }
        if let Some(sha) = &outcome.committed {
            println!("Commit: {}", &sha[..sha.len().min(9)]);
        }
        for warning in &outcome.warnings {
            println!("{warning}");
        }
        println!("The join of '{name}' is no longer blocked by the base.");
    }
    ExitCode::SUCCESS
}

/// `arc replay` owns its exit code rather than borrowing the dispatcher's;
/// [`replay_exit_status`] states which outcome means what.
fn run_replay(paths: &Paths, name: &str, mode: ReplayMode, json: bool, quiet: bool) -> ExitCode {
    match mode {
        ReplayMode::Start => {}
        ReplayMode::Continue => {
            let outcome = arc_repo_root()
                .and_then(|repo| tugarc_core::replay_resume::replay_continue(paths, &repo, name));
            return finish_replay(name, outcome, json, quiet);
        }
        ReplayMode::Abort => {
            let aborted = arc_repo_root()
                .and_then(|repo| tugarc_core::replay_resume::replay_abort(paths, &repo, name));
            return match aborted {
                Err(e) => engine_failed("arc replay", json, e),
                Ok(aborted) => {
                    if json {
                        print_ok("arc replay", serde_json::json!({ "aborted": aborted }));
                    } else if !quiet {
                        if aborted {
                            println!(
                                "{name}'s stopped replay was abandoned; the arc stands where it stood"
                            );
                        } else {
                            println!("{name} has no stopped replay to abandon");
                        }
                    }
                    ExitCode::SUCCESS
                }
            };
        }
    }
    // The replay draws its phases on the block it runs under; with no calling
    // session there is nothing to draw on and nothing is kept.
    let reporting = crate::session_identity::have_calling_session();
    let needles = vec!["arc replay".to_string()];
    let of: Vec<String> = replay::REPLAY_PHASES
        .iter()
        .map(|p| p.to_string())
        .collect();
    let mut run: Option<PhaseRun> = None;
    let outcome = arc_repo_root().and_then(|repo| {
        tugarc_core::replay_resume::replay_resolving(paths, &repo, name, &mut |n| {
            if !reporting {
                return;
            }
            let phase = replay::REPLAY_PHASES[n];
            let next = PhaseRun::advance(run.take(), n, Some(phase), &of, now_ms());
            let _ = post_report(&next.report("arc replay", phase, needles.clone()));
            run = Some(next);
        })
    });
    let outcome = match outcome {
        Ok(o) => o,
        Err(e) => return engine_failed("arc replay", json, e),
    };
    if let Some(run) = run {
        let label = "arc replay";
        let report = match &outcome {
            ReplayOutcome::Replayed { mapping, .. } => {
                PhaseRun::advance(Some(run), of.len(), None, &of, now_ms()).report(
                    label,
                    &format!("replayed {} round(s)", mapping.len()),
                    needles,
                )
            }
            ReplayOutcome::Recorded { .. } | ReplayOutcome::Current => {
                let text = if matches!(outcome, ReplayOutcome::Current) {
                    "current"
                } else {
                    "recorded"
                };
                PhaseRun::advance(Some(run), of.len(), None, &of, now_ms())
                    .report(label, text, needles)
            }
            ReplayOutcome::Deferred { detail, .. } => run.stopped_report(
                label,
                &format!("deferred: {detail}"),
                "pass",
                needles,
                now_ms(),
            ),
            ReplayOutcome::Conflicted { round_subject, .. }
            | ReplayOutcome::Stopped { round_subject, .. } => run.stopped_report(
                label,
                &format!("conflicts at {round_subject}"),
                "fail",
                needles,
                now_ms(),
            ),
        };
        let _ = post_report(&report);
    }
    finish_replay(name, Ok(outcome), json, quiet)
}

/// Which form of `arc replay` ran.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ReplayMode {
    Start,
    Continue,
    Abort,
}

impl ReplayMode {
    fn from_flags(cont: bool, abort: bool) -> Self {
        match (cont, abort) {
            (true, _) => ReplayMode::Continue,
            (_, true) => ReplayMode::Abort,
            _ => ReplayMode::Start,
        }
    }
}

fn finish_replay(
    name: &str,
    outcome: Result<ReplayOutcome, tugarc_core::ArcError>,
    json: bool,
    quiet: bool,
) -> ExitCode {
    let outcome = match outcome {
        Ok(o) => o,
        Err(e) => return engine_failed("arc replay", json, e),
    };
    if json {
        print_ok("arc replay", &outcome);
    } else if !quiet {
        print_replay(name, &outcome);
    }
    ExitCode::from(replay_exit_status(&outcome))
}

/// Verify the fit, and print the report the ending reads.
///
/// The report is a finished document: the per-surface table, then exactly one
/// receipt line. There is nothing a filter can extract that the receipt has
/// not already extracted.
fn run_verify(
    paths: &Paths,
    name: &str,
    base: Option<String>,
    head: Option<String>,
    fresh: bool,
    json: bool,
    quiet: bool,
) -> ExitCode {
    const COMMAND: &str = "arc verify";
    let repo = match repo_or_report(COMMAND, json) {
        Ok(r) => r,
        Err(code) => return code,
    };
    // One surface row per surface, posted as each starts and lands, so the
    // verify draws on the block it runs under while its checks run.
    let reporting = crate::session_identity::have_calling_session();
    let mut surfaces = crate::report_unit::SurfaceReport::new(vec!["arc verify".to_string()]);
    let wrap = verify_wrapper(&tugarc_core::ops::worktree_path(&repo, name));
    let mut verdict = verify_verdicts();
    // The record a verify relies on and writes is the test ledger these
    // paths name, so a redirected data root keeps its own.
    let memo = tugarc_core::surfaces::VerifyMemo {
        ledger: paths.test_results_db.clone(),
        fresh,
        tool_use_id: crate::report::tool_use_id(),
    };
    let report = match tugarc_core::surfaces::verify_watched(
        paths,
        &repo,
        name,
        base.as_deref(),
        head.as_deref(),
        tugarc_core::surfaces::VerifyHooks {
            wrap: &wrap,
            verdict: &mut verdict,
            watch: &mut |event| {
                if reporting {
                    let _ = post_report(&surfaces.event(event, now_ms()));
                }
            },
            memo: Some(&memo),
        },
    ) {
        Ok(r) => r,
        Err(e) => return engine_failed(COMMAND, json, e),
    };
    // The verify ran every surface it planned: say the run finished, so its
    // panel can be green rather than left asking whether it ended.
    if reporting {
        let _ = post_report(&surfaces.finish());
    }

    if json {
        print_ok(COMMAND, &report);
    } else if !quiet {
        print_verify(&report);
    }
    ExitCode::from(report.exit_code())
}

/// The wrapper a verify runs its checks through: the hook's own rewrite, over
/// the same runner table the hook reads for a call made from the worktree —
/// the built-ins and the project's `[[tugtool.report.runner]]` rows — so a
/// check a hand-typed call would have wrapped is wrapped here the same way.
/// A known kind gets this binary's `test run --kind …`, a row that reports
/// itself runs as declared (the children inherit the call id already), and
/// a command the table does not know runs as declared. No second table, and
/// no hook protocol: one rewrite, read from a string.
pub(crate) fn verify_wrapper(worktree: &std::path::Path) -> impl Fn(&str) -> String + use<> {
    let cwd = worktree.to_string_lossy().into_owned();
    let runners = crate::runners::for_cwd(Some(&cwd));
    let tugtool = crate::commands::hook::hook_binary();
    move |command: &str| {
        crate::commands::hook::rewrite_command(command, Some(&cwd), None, &tugtool, &runners)
            .unwrap_or_else(|| command.to_string())
    }
}

/// The reader a verify asks after each check exits: what the wrapped child
/// recorded, read from the test ledger under this call's id by the shared
/// reader the base-motion engine's re-audit asks too, and carried onto the
/// verify's own row type. With no call id, or no ledger, every answer is
/// `None` and the row falls back to the check and its exit code.
fn verify_verdicts() -> impl FnMut(&str) -> Option<tugarc_core::surfaces::ChildVerdict> + use<> {
    let mut verdicts = tugtool_core::test_ledger::call_verdicts(crate::report::tool_use_id());
    move |command: &str| {
        verdicts(command).map(|v| tugarc_core::surfaces::ChildVerdict {
            passed: v.passed,
            total: v.total,
            title: v.title,
            message: v.message,
        })
    }
}

/// How many moved paths reached a check, out of how many moved: "none of 3
/// moved paths reach it", "2 of 14 moved paths reach it".
fn moved_text(moved: Option<usize>, reaching: usize) -> String {
    let moved = moved.unwrap_or(0);
    let noun = if moved == 1 { "path" } else { "paths" };
    if reaching == 0 {
        format!("none of {moved} moved {noun} reach it")
    } else {
        format!("{reaching} of {moved} moved {noun} reach it")
    }
}

/// The first few reaching paths, for a report line.
fn reaching_text(reaching: &[String]) -> String {
    const SHOWN: usize = 3;
    if reaching.is_empty() {
        return String::new();
    }
    let mut text = format!(
        " ({}",
        reaching
            .iter()
            .take(SHOWN)
            .map(String::as_str)
            .collect::<Vec<_>>()
            .join(", ")
    );
    if reaching.len() > SHOWN {
        text.push_str(&format!(", +{} more", reaching.len() - SHOWN));
    }
    text.push(')');
    text
}

fn print_verify(report: &tugarc_core::surfaces::VerifyReport) {
    if !report.unclaimed.is_empty() {
        println!(
            "{} paths match no declared surface:",
            report.unclaimed.len()
        );
        for path in &report.unclaimed {
            println!("  {}", path);
        }
        println!("\nDeclare a surface for them in .tugtool/config.toml:\n");
        println!("  [[tugtool.arc.surface]]");
        println!("  name  = \"<name>\"");
        println!("  paths = [{}]", declaration_hint(&report.unclaimed));
        println!("  check = []");
        println!();
    }

    if !report.surfaces.is_empty() {
        println!("surface      paths  checks  result");
        for surface in &report.surfaces {
            let ran = surface
                .commands
                .iter()
                .filter(|c| c.status == "ran")
                .count();
            let result = if surface.red {
                match (surface.passed, surface.total) {
                    (Some(passed), Some(total)) if total > 0 => {
                        format!("red ({} of {total} failed)", total - passed)
                    }
                    _ => "red".to_string(),
                }
            } else if surface.commands.is_empty() {
                "claimed, unchecked".to_string()
            } else if surface.commands.iter().any(|c| c.status == "stopped") {
                "stopped (another check went red)".to_string()
            } else if surface.relied_on_record {
                "ok (relied on the record)".to_string()
            } else if let carried @ 1.. = surface
                .commands
                .iter()
                .filter(|c| c.status == "recorded")
                .count()
            {
                format!("ok ({carried} carried on the record)")
            } else if surface.borrowed_from.is_empty() {
                "ok".to_string()
            } else {
                format!("ok (checked by {})", surface.borrowed_from.join(", "))
            };
            println!(
                "{:<12} {:>5}  {:>6}  {}",
                surface.name,
                surface.paths.len(),
                ran,
                result
            );
            for command in &surface.commands {
                match command.status.as_str() {
                    "recorded" => {
                        if let Some(row) = &command.relied_on {
                            println!(
                                "               carried, {}: green on record {} at {} ({}): {}",
                                moved_text(command.moved, 0),
                                ago(row.recorded_at),
                                row.head.chars().take(10).collect::<String>(),
                                secs_text(row.wall_secs),
                                command.command
                            );
                        }
                    }
                    "already-run" => println!(
                        "               already run for {}: {}",
                        command.already_run_for.as_deref().unwrap_or("?"),
                        command.command
                    ),
                    "not-reached" => {
                        println!("               not reached: {}", command.command)
                    }
                    "stopped" => println!(
                        "               stopped, another check went red: {}",
                        command.command
                    ),
                    _ if command.exit_code.is_some_and(|code| code != 0) => {
                        println!(
                            "               failed (exit {}): {}",
                            command.exit_code.unwrap_or(-1),
                            command.command
                        );
                        if let Some(title) = &command.title {
                            match &command.message {
                                Some(message) => {
                                    println!("               first failure: {title}: {message}")
                                }
                                None => println!("               first failure: {title}"),
                            }
                        }
                    }
                    _ => {}
                }
                if command.status == "ran" {
                    match (&command.since_head, command.moved) {
                        (Some(since), Some(_)) if !command.reds.is_empty() => println!(
                            "               ran, {} since its red at {}{}, and the {} it failed{}: {}",
                            moved_text(command.moved, command.reaching.len()),
                            since.chars().take(10).collect::<String>(),
                            reaching_text(&command.reaching),
                            if command.reds.len() == 1 {
                                "file".to_string()
                            } else {
                                format!("{} files", command.reds.len())
                            },
                            reaching_text(&command.reds),
                            command.command
                        ),
                        (Some(since), Some(_)) => println!(
                            "               ran, {} since {}{}: {}",
                            moved_text(command.moved, command.reaching.len()),
                            since.chars().take(10).collect::<String>(),
                            reaching_text(&command.reaching),
                            command.command
                        ),
                        _ => println!(
                            "               ran, no green run on record to count from: {}",
                            command.command
                        ),
                    }
                }
            }
        }
        println!();
        if let Some(note) = &report.record_note {
            println!("the test record was not used for every check: {note}\n");
        }
        if report.verdict == "red"
            && let Some(call) = crate::report::tool_use_id()
        {
            println!(
                "every red recorded under this call: tugtool test last --call {call} --failures\n"
            );
        }
        print_red_history(report);
    }

    println!("{}", report.receipt);
}

/// On a red verify, what the records hold of each failing test on the base
/// branch, then the sentence that says whose red it is. Prints nothing when
/// the verify was not red; on a red one with no recorded failure, only the
/// sentence, since it holds whatever the record says.
fn print_red_history(report: &tugarc_core::surfaces::VerifyReport) {
    if report.verdict != "red" {
        return;
    }
    if let Some(base_branch) = &report.base_branch {
        println!("whose reds these are, from the record:");
        for red in &report.reds {
            println!(
                "  {}",
                tugtool_core::red_history::describe(red, base_branch)
            );
        }
    }
    println!("{}\n", tugtool_core::red_history::WHOSE_RED);
}

/// How long ago an epoch second was, as a verify report says it.
fn ago(at: i64) -> String {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(at);
    let secs = (now - at).max(0);
    match secs {
        0..=59 => format!("{secs}s ago"),
        60..=3599 => format!("{}m ago", secs / 60),
        _ => format!("{}h{:02}m ago", secs / 3600, (secs % 3600) / 60),
    }
}

/// A check's wall time, as a verify report says it.
fn secs_text(secs: f64) -> String {
    if secs < 60.0 {
        format!("{secs:.1}s")
    } else {
        format!("{}m{:02}s", secs as u64 / 60, secs as u64 % 60)
    }
}

/// The `paths = [...]` line a refusal suggests: the directories the unclaimed
/// paths sit in, so the reader edits a declaration rather than composing one.
fn declaration_hint(unclaimed: &[String]) -> String {
    let mut prefixes: Vec<String> = Vec::new();
    for path in unclaimed {
        let prefix = match path.find('/') {
            Some(at) => path[..=at].to_string(),
            None => path.clone(),
        };
        if !prefixes.contains(&prefix) {
            prefixes.push(prefix);
        }
    }
    prefixes
        .iter()
        .map(|p| format!("\"{}\"", p))
        .collect::<Vec<_>>()
        .join(", ")
}
fn run_undo(paths: &Paths, name: Option<&str>, list: bool, json: bool, quiet: bool) -> ExitCode {
    let repo = match repo_or_report("arc undo", json) {
        Ok(r) => r,
        Err(code) => return code,
    };

    if list {
        let ops: Vec<_> = tugarc_core::list_ops(paths, &repo)
            .into_iter()
            .filter(|op| name.is_none_or(|n| op.arc == n))
            .collect();
        if json {
            print_ok("arc undo", &ops);
        } else if !quiet {
            print_oplog(&ops);
        }
        return ExitCode::from(0);
    }

    let outcome = match tugarc_core::undo_in(paths, &repo, name) {
        Ok(o) => o,
        Err(e) => return engine_failed("arc undo", json, e),
    };
    if json {
        print_ok("arc undo", &outcome);
    } else if !quiet {
        print_undo(&outcome);
    }
    ExitCode::from(0)
}

fn print_oplog(ops: &[tugarc_core::OpPayload]) {
    if ops.is_empty() {
        println!("No operations recorded.");
        return;
    }
    for op in ops {
        // Say why an operation cannot be undone, rather than only whether —
        // "died mid-flight" and "already reversed" are different facts and the
        // difference is what a reader acts on. The undoable case asks
        // `is_undoable` rather than re-deriving it, so the list cannot promise
        // an undo the verb would then decline.
        //
        // An undo that nothing has reversed reads `redoable`, asking
        // `is_redoable` for the same reason: one predicate decides, and the
        // list reports what it says.
        let state = match (&op.after, op.undone_by) {
            (_, Some(by)) => format!("undone by {}", by),
            // An incomplete join carrying progress is not a mystery: it is a
            // teardown waiting for `--continue`, and the list says how far it
            // got rather than leaving the reader to guess what half happened.
            (None, _) => match &op.join {
                Some(progress) => format!("incomplete (teardown at {:?})", progress.phase),
                None => "incomplete".to_string(),
            },
            _ if op.is_redoable() => "redoable".to_string(),
            _ if op.is_undoable() => "undoable".to_string(),
            _ => "not undoable".to_string(),
        };
        println!(
            "  {:>4}  {:<8} {:<20} {}  ({})",
            op.seq,
            op.verb.as_str(),
            op.arc,
            op.recorded_at,
            state
        );
    }
}

fn run_redo(paths: &Paths, name: Option<&str>, list: bool, json: bool, quiet: bool) -> ExitCode {
    let repo = match repo_or_report("arc redo", json) {
        Ok(r) => r,
        Err(code) => return code,
    };

    // One printer, two flags: `undo --list` and `redo --list` are the same
    // question about the same log, and two spellings of it would drift.
    if list {
        let ops: Vec<_> = tugarc_core::list_ops(paths, &repo)
            .into_iter()
            .filter(|op| name.is_none_or(|n| op.arc == n))
            .collect();
        if json {
            print_ok("arc redo", &ops);
        } else if !quiet {
            print_oplog(&ops);
        }
        return ExitCode::from(0);
    }

    let outcome = match tugarc_core::redo_in(paths, &repo, name) {
        Ok(o) => o,
        Err(e) => return engine_failed("arc redo", json, e),
    };
    if json {
        print_ok("arc redo", &outcome);
    } else if !quiet {
        print_redo(&outcome);
    }
    ExitCode::from(0)
}

fn print_redo(outcome: &tugarc_core::RedoOutcome) {
    println!(
        "Redid the {} of {} (operation {})",
        outcome.verb.as_str(),
        outcome.arc,
        outcome.original_seq
    );
    if let Some(base) = &outcome.base_tip {
        println!("  base back at {}", short(base));
    }
    if let Some(tip) = &outcome.arc_tip {
        println!("  {} at {}", outcome.arc, short(tip));
    }
    if !outcome.handed_back_left_in_place.is_empty() {
        println!(
            "  left in the base checkout (handed back by the original discard): {}",
            outcome.handed_back_left_in_place.join(", ")
        );
    }
    for w in &outcome.warnings {
        println!("  warning: {}", w);
    }
}

fn print_undo(outcome: &tugarc_core::UndoOutcome) {
    println!(
        "Undid the {} of {} (operation {})",
        outcome.verb.as_str(),
        outcome.arc,
        outcome.seq
    );
    if let Some(base) = &outcome.base_tip {
        println!("  base back at {}", short(base));
    }
    if let Some(tip) = &outcome.arc_tip {
        println!("  {} restored at {}", outcome.arc, short(tip));
    }
    if !outcome.handed_back_left_in_place.is_empty() {
        println!(
            "  left in the base checkout (handed back by the discard, not clawed back): {}",
            outcome.handed_back_left_in_place.join(", ")
        );
    }
    if outcome.restored_unbound {
        println!("  restored unbound — bind it to a card to resume it");
    }
    for w in &outcome.warnings {
        println!("  warning: {}", w);
    }
}

fn short(sha: &str) -> &str {
    &sha[..sha.len().min(9)]
}

/// What a replay brought in, and what that does to the checks already run.
/// A session that replays onto a base it has not seen learns here what
/// arrived, so it can say so rather than report its old verdict as current.
fn print_brought_in(brought_in: &[tugarc_core::BroughtIn]) {
    if brought_in.is_empty() {
        return;
    }
    println!(
        "Brought in from the base ({} commit{}):",
        brought_in.len(),
        if brought_in.len() == 1 { "" } else { "s" }
    );
    for commit in brought_in {
        println!("  {} {}", short(&commit.sha), commit.subject);
    }
    println!(
        "Checks run before this replay ran on a tree without these, so they no longer count: run them again here."
    );
}

/// The paths the shared cache resolved, as things to check: a recalled
/// resolution was right for some earlier merge, and nobody has looked at it
/// on this tree.
fn print_recalled(recalled: &[String]) {
    if recalled.is_empty() {
        return;
    }
    println!("Recalled from the resolution cache — check each before you trust it:");
    for path in recalled {
        println!("  recalled  {path}");
    }
}

fn print_replay(name: &str, outcome: &ReplayOutcome) {
    match outcome {
        ReplayOutcome::Replayed {
            base_head,
            mapping,
            brought_in,
            recalled,
        } => {
            println!(
                "Replayed {} round{} of {} onto {}",
                mapping.len(),
                if mapping.len() == 1 { "" } else { "s" },
                name,
                short(base_head)
            );
            for (old, new) in mapping {
                println!("  {} → {}", short(old), short(new));
            }
            print_recalled(recalled);
            print_brought_in(brought_in);
        }
        ReplayOutcome::Recorded {
            base_head,
            remapped,
            unmapped,
        } => {
            println!("Recorded {}'s rebase onto {}", name, short(base_head));
            if !remapped.is_empty() {
                println!("  remapped: {}", remapped.join(", "));
            }
            if !unmapped.is_empty() {
                println!(
                    "  unmapped (no unique match — left as they were): {}",
                    unmapped.join(", ")
                );
            }
        }
        ReplayOutcome::Current => println!("{} is current with its base", name),
        ReplayOutcome::Conflicted {
            base_head,
            round,
            round_subject,
            paths,
        } => {
            println!(
                "{} cannot replay onto {}: round {} \"{}\" conflicts in:",
                name,
                short(base_head),
                short(round),
                round_subject
            );
            for path in paths {
                println!("  {}", path);
            }
            println!("Run `tugtool arc replay {name}` to stop the replay there and resolve them.");
        }
        ReplayOutcome::Stopped {
            base_head,
            round,
            round_subject,
            paths,
            recalled,
        } => {
            println!(
                "{} stopped replaying onto {} at round {} \"{}\".",
                name,
                short(base_head),
                short(round),
                round_subject
            );
            if paths.is_empty() {
                println!("Nothing is left to resolve.");
            } else {
                println!("Resolve these in the arc worktree, then `git add` them:");
                for path in paths {
                    println!("  {}", path);
                }
            }
            print_recalled(recalled);
            println!(
                "Then run `tugtool arc replay {name} --continue`, or `tugtool arc replay {name} --abort` to put the arc back."
            );
        }
        ReplayOutcome::Deferred { reason, detail } => {
            println!("{} was not replayed ({}): {}", name, reason, detail);
        }
    }
}

// --- the arc ([P01], Spec S06, Spec S07) -----------------------------------

/// What `arc run` did, and what the arc says afterwards.
#[derive(Serialize)]
struct ArcRunPayload {
    // `name`, not `arc`: the sibling `arc` key below is the record itself.
    name: String,
    /// An `arc-start` line was written — a new arc opened.
    started: bool,
    /// A stopped arc was picked back up ([P11]).
    resumed: bool,
    arc: ArcRecord,
    /// The session the arc was actually seated against — the server's
    /// answer, not the id this process was born with ([P01]).
    tug_session_id: String,
}

#[derive(Serialize)]
struct ArcReportPayload {
    // `name`, not `arc`: the sibling `arc` key below is the record itself.
    name: String,
    /// `null` for an arc with no arc, which is every arc created by hand.
    arc: Option<ArcRecord>,
}

/// The project root the arc's record lives under: `--project` as the user
/// spelled it ([L29] — the CLI never canonicalizes), else the enclosing
/// project. Not the cwd: a verb run from a subdirectory reads the same log.
fn arc_project_root(project: Option<std::path::PathBuf>) -> Result<std::path::PathBuf, String> {
    match project {
        Some(_) => binding_project(project),
        None => tugtool_core::config::find_project_root().map_err(|e| e.to_string()),
    }
}

/// Report where an arc's documents live and which of them exist ([P01]).
///
/// An arc with no directory is a state rather than an error: exit 0, both
/// absent. `--ensure` creates the directory and keeps `.tug/` out of git, so a
/// skill that is about to write a brief needs one call, not three.
///
/// `--ensure --bind` also binds the calling session to the arc, through the
/// same `/api/arc` `bind` op `tugtool arc bind` posts, so the server's
/// `bind_arc` mints and lists the directory the ensure just made. It is the
/// door's first act: until the binding exists the Session card's Z2 cell
/// reads `TASKS` over a session that is plainly writing an arc's brief, and
/// the door used to bind last, at `arc run`. The directory is ensured before
/// the bind is attempted, so a bind the instance refuses leaves the documents
/// in place and the refusal on stderr.
fn run_documents(
    name: &str,
    ensure: bool,
    bind: bool,
    json: bool,
    quiet: bool,
) -> Result<(), AppError> {
    tugarc_core::validate_arc_name(name).map_err(ArcError::InvalidName)?;
    let root = tugtool_core::find_repo_root().map_err(|e| e.to_string())?;
    let dir = tugarc_core::documents_dir(&root, name);

    if ensure {
        std::fs::create_dir_all(&dir)
            .map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
        tugarc_core::ensure_tug_excluded(&root);
    }

    let bound_session = if bind {
        let session = calling_session_id("arc binding", None)?;
        let project = binding_project(None)?;
        let response = post_arc_api(serde_json::json!({
            "op": "bind",
            "tug_session_id": session.session_id,
            "project_dir": project.to_string_lossy(),
            "arc": name,
        }))
        .map_err(|e| refuse(&session, e))?;
        Some(answered_session(&response, &session))
    } else {
        None
    };

    let brief = tugarc_core::brief_file(&root, name);
    let plan = tugarc_core::plan_file(&root, name);
    let tasks = tugarc_core::tasks_file(&root, name);
    let sketch = tugarc_core::sketch_file(&root, name);
    let payload = DocumentsPayload {
        arc: name.to_string(),
        dir: dir.display().to_string(),
        brief: brief.display().to_string(),
        plan: plan.display().to_string(),
        tasks: tasks.display().to_string(),
        sketch: sketch.display().to_string(),
        brief_exists: brief.is_file(),
        plan_exists: plan.is_file(),
        tasks_exists: tasks.is_file(),
        sketch_exists: sketch.is_file(),
        bound_session,
    };

    if json {
        print_ok("arc documents", &payload);
    } else if !quiet {
        let mark = |there: bool| if there { "exists" } else { "absent" };
        println!("arc:    {}", payload.arc);
        println!("dir:    {}", payload.dir);
        println!("brief:  {} ({})", payload.brief, mark(payload.brief_exists));
        println!("plan:   {} ({})", payload.plan, mark(payload.plan_exists));
        println!("tasks:  {} ({})", payload.tasks, mark(payload.tasks_exists));
        println!(
            "sketch: {} ({})",
            payload.sketch,
            mark(payload.sketch_exists)
        );
        if let Some(bound) = payload.bound_session.as_deref() {
            println!("bound:  session {bound}");
        }
    }
    Ok(())
}

/// `arc documents` — the directory and every document, with existence.
#[derive(Debug, Serialize)]
struct DocumentsPayload {
    #[serde(rename = "arc")]
    arc: String,
    dir: String,
    brief: String,
    plan: String,
    tasks: String,
    /// The record of where the work came from: what is wanted, then the
    /// shape the work will take.
    sketch: String,
    brief_exists: bool,
    plan_exists: bool,
    tasks_exists: bool,
    sketch_exists: bool,
    /// The session `--bind` bound, as the server named it; absent without
    /// `--bind`.
    #[serde(skip_serializing_if = "Option::is_none")]
    bound_session: Option<String>,
}

/// Hand a document to the arc (Spec S06).
///
/// Writes the record, then tells the instance that owns the calling session
/// about it over the same `POST /api/arc` route the other session-addressed
/// verbs use. The server binds the session to the arc and returns; the first
/// stage rotates on that session's own turn end ([P05]), never on arrival.
fn run_arc_run(
    paths: &Paths,
    name: &str,
    project: Option<std::path::PathBuf>,
    session: Option<String>,
    json: bool,
    quiet: bool,
) -> Result<(), AppError> {
    // The arc runs on a card: every stage is a rotation of the calling
    // session's own tugcode ([B05]). Without a session there is nowhere for a
    // stage to go, so this refuses rather than recording an arc nobody can run.
    let session = calling_session_id("an arc", session.as_deref())?;
    let root = arc_project_root(project.clone())?;
    // A done arc is a re-audit, and the re-audit is the server's to open: it
    // holds the engine's quiet re-stamp, and a press while that job runs
    // inside its horizon must refuse rather than seat a second answer beside
    // it. So the CLI takes the Re-audit button's own door, and the refusal
    // reads the same from both.
    if tugarc_core::arc::read_arc(paths, &root, name).is_some_and(|record| record.done) {
        let response = post_instance_api(
            "/api/arc",
            "a re-audit",
            serde_json::json!({
                "op": "arc_resume",
                "tug_session_id": session.session_id,
                "project_dir": binding_project(project)?.to_string_lossy(),
                "arc": name,
            }),
        )
        .map_err(|e| refuse(&session, e))?;
        let seated = answered_session(&response, &session);
        let arc = tugarc_core::arc::read_arc(paths, &root, name).ok_or_else(|| {
            AppError::Exit1(
                "arc_unreadable",
                format!("re-audited '{name}' but could not read its arc back"),
            )
        })?;
        if json {
            print_ok(
                "arc run",
                ArcRunPayload {
                    name: name.to_string(),
                    started: false,
                    resumed: true,
                    arc,
                    tug_session_id: seated.clone(),
                },
            );
        } else if !quiet {
            println!("Arc on '{name}' is done but its audit is stale — re-auditing");
            println!(
                "Session {seated} is bound to it; the first stage rotates when this turn ends."
            );
            print_rotation_note(&session, &seated);
        }
        return Ok(());
    }
    let tugarc_core::OpenOutcome {
        started,
        resumed,
        reaudit,
        record: arc,
    } = tugarc_core::ops::open_arc_by(
        paths,
        &root,
        name,
        &crate::session_identity::work_by(None),
        session.engine.as_deref(),
    )?;

    // The record is written before the kick, so a tugcast that never hears
    // about the arc still has one to find on its next pass.
    let response = post_arc_api(serde_json::json!({
        "op": "arc_run",
        "tug_session_id": session.session_id,
        "project_dir": binding_project(project)?.to_string_lossy(),
        "arc": name,
    }))
    .map_err(|e| refuse(&session, e))?;
    // The server resolves once more at its own door, so its answer is the
    // last word on which session the arc was seated against — never the id
    // that was posted ([P01]).
    let seated = answered_session(&response, &session);

    if json {
        print_ok(
            "arc run",
            ArcRunPayload {
                name: name.to_string(),
                started,
                resumed,
                arc,
                tug_session_id: seated.clone(),
            },
        );
    } else if !quiet {
        match (started, resumed) {
            (true, _) => println!(
                "Arc opened on '{}' for {}",
                name,
                arc.document.as_deref().unwrap_or("(no document)")
            ),
            (false, true) if reaudit => println!(
                "Arc on '{}' is done but its audit is stale — re-auditing",
                name
            ),
            (false, true) => println!(
                "Arc on '{}' is stopped in {} — resuming",
                name,
                arc.resume
                    .map(|stage| stage.as_str())
                    .unwrap_or("an unrecorded stage")
            ),
            (false, false) => println!("Arc on '{}' is already open", name),
        }
        println!("Session {seated} is bound to it; the first stage rotates when this turn ends.");
        print_rotation_note(&session, &seated);
    }
    Ok(())
}

/// Report the arc (Spec S07). No arc exits 0 with `arc: null`: an arc without
/// an arc is a state, not an error.
fn run_arc_report(
    paths: &Paths,
    name: &str,
    project: Option<std::path::PathBuf>,
    json: bool,
    quiet: bool,
) -> Result<(), AppError> {
    let root = arc_project_root(project)?;
    let arc = tugarc_core::read_arc(paths, &root, name);

    if json {
        print_ok(
            "arc record",
            ArcReportPayload {
                name: name.to_string(),
                arc,
            },
        );
    } else if !quiet {
        match arc {
            None => println!("arc: (none)"),
            Some(arc) => print_arc(&arc),
        }
    }
    Ok(())
}

fn print_arc(arc: &ArcRecord) {
    let undeclared = "(not recorded)";
    println!(
        "document:  {}",
        arc.document.as_deref().unwrap_or(undeclared)
    );
    println!("plan:      {}", arc.plan.as_deref().unwrap_or(undeclared));
    // "(unowned)" rather than "(not recorded)": an arc with no owner is not a
    // record with a gap in it, it is an arc every runner may judge — which is
    // what a standalone launch and every pre-owner log read as.
    println!("owner:     {}", arc.owner.as_deref().unwrap_or("(unowned)"));
    let stage = match (&arc.stopped, arc.current_stage()) {
        (Some((stage, reason)), _) => format!("{} (stopped: {})", stage.as_str(), reason),
        (None, Some(stage)) if arc.done => format!("{} (done)", stage.as_str()),
        (None, Some(stage)) => stage.as_str().to_string(),
        (None, None) => "(none rotated yet)".to_string(),
    };
    println!("stage:     {}", stage);
    for line in &arc.stages {
        println!(
            "  {}  {}  {}  {}",
            line.at,
            line.stage.as_str(),
            line.session_id,
            line.model.as_deref().unwrap_or("(account default)")
        );
    }
    for note in &arc.notes {
        println!("note:      {}", note);
    }
}

// --- session↔arc binding ([P04], Spec S04) --------------------------------

/// Resolve `--project` (default cwd) to an absolute path, as the user spelled
/// it. The CLI never canonicalizes ([L29]) — `/api/arc` is the gateway.
fn binding_project(project: Option<std::path::PathBuf>) -> Result<std::path::PathBuf, String> {
    let cwd = std::env::current_dir().map_err(|e| format!("cannot resolve cwd: {e}"))?;
    Ok(match project {
        Some(p) if p.is_absolute() => p,
        Some(p) => cwd.join(p),
        None => cwd,
    })
}

/// POST one binding request to the instance that owns the session.
///
/// Unlike `/api/draft` — whose target is the machine-global changes ledger, so
/// any live instance is a valid conduit — `sessions.db` is **per-instance**. A
/// bind must land on the instance holding the session, so this tries the
/// cwd-derived instance first (`find_for_cwd` reaches through an arc worktree
/// to its main checkout, so it is usually right on the first try) and then
/// walks every live instance, taking `unknown_session` as "not this one" and
/// moving on.
///
/// `resolve_port_*` is deliberately not used here: it collapses the registry to
/// a single port by design ([D09]), which is the right answer for a
/// machine-global write and the wrong one for a per-instance ledger.
fn post_arc_api(body: serde_json::Value) -> Result<serde_json::Value, String> {
    post_instance_api("/api/arc", "arc binding", body)
}

/// The same try-each-instance POST, for any per-instance tugcast API.
///
/// `subject` is what the "no instance was found" failure names. It is a
/// parameter rather than a literal because the text is read by whoever ran the
/// verb, and a rotation must not report an arc binding it never asked for
/// ([P03]).
pub(crate) fn post_instance_api(
    path: &str,
    subject: &str,
    body: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let ports = instance_ports();
    if ports.is_empty() {
        return Err(format!(
            "{subject} goes through a running Tug instance, but none was found"
        ));
    }
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .build()
        .into();
    walk_instances(&agent, ports, path, body)
}

/// Every live instance's tugcast port, the cwd's own instance first
/// (`find_for_cwd` reaches through an arc worktree to its main checkout, so
/// it is usually the one that answers).
pub(crate) fn instance_ports() -> Vec<u16> {
    let mut ports: Vec<u16> = Vec::new();
    if let Ok(Some(instance)) = std::env::current_dir()
        .map_err(|_| ())
        .and_then(|cwd| tugcore::registry::find_for_cwd(&cwd).map_err(|_| ()))
    {
        ports.push(instance.tugcast_port);
    }
    for instance in tugcore::registry::list_live().unwrap_or_default() {
        if !ports.contains(&instance.tugcast_port) {
            ports.push(instance.tugcast_port);
        }
    }
    ports
}

/// How long one bounded POST may take, connect to last byte.
const BOUNDED_POST: std::time::Duration = std::time::Duration::from_millis(1500);

/// [`post_instance_api`]'s twin for telemetry: the same walk and the same
/// reading of its answers, with every request bounded by [`BOUNDED_POST`].
///
/// For a caller that reports while something else runs — a progress line
/// posted from inside a test recipe — where an instance that accepts the
/// connection and never answers would otherwise stall the recipe it rides.
pub(crate) fn post_instance_api_bounded(
    path: &str,
    body: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let ports = instance_ports();
    if ports.is_empty() {
        return Err("no running Tug instance was found".to_string());
    }
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_global(Some(BOUNDED_POST))
        .build()
        .into();
    walk_instances(&agent, ports, path, body)
}

/// POST `body` to each port in turn and stop at the first `{"status":"ok"}`.
///
/// The agent must not treat a non-2xx as an error: `unknown_session` arrives
/// as a 404 whose *body* is the answer the loop branches on, and ureq's
/// default turns a non-2xx into an error that discards it.
fn walk_instances(
    agent: &ureq::Agent,
    ports: Vec<u16>,
    path: &str,
    body: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let mut last_error = None;
    // **A refusal outranks a shrug.** `unknown_session` is one instance
    // saying "not mine, keep walking"; anything else is the instance that
    // *owns* the session telling the caller why it said no. Keeping only the
    // last error let a bystander's shrug overwrite the owner's sentence, so a
    // bind displaced by a running arc reported `unknown_session` instead
    // of naming the arc — on any machine with a second instance live,
    // which is every machine running an app-test beside a real app.
    let mut owner_error: Option<String> = None;
    for port in ports {
        let url = format!("http://127.0.0.1:{port}{path}");
        let response = match agent.post(&url).send_json(body.clone()) {
            Ok(r) => r,
            Err(e) => {
                last_error = Some(format!("cannot reach tugcast at {url}: {e}"));
                continue;
            }
        };
        let value: serde_json::Value = match response.into_body().read_json() {
            Ok(v) => v,
            Err(e) => {
                last_error = Some(format!("bad response from tugcast: {e}"));
                continue;
            }
        };
        if value.get("status").and_then(|s| s.as_str()) == Some("ok") {
            return Ok(value);
        }
        let message = value
            .get("message")
            .and_then(|m| m.as_str())
            .unwrap_or("unknown error")
            .to_string();
        if message != "unknown_session" && owner_error.is_none() {
            owner_error = Some(message.clone());
        }
        last_error = Some(message);
    }
    Err(owner_error
        .or(last_error)
        .unwrap_or_else(|| "no instance accepted the request".to_string()))
}

/// The calling session, **resolved** to its line's live segment, or the
/// actionable error naming what to do.
///
/// Every session-addressed arc verb starts here. The raw `$TUG_SESSION_ID`
/// is not an answer: it is frozen at spawn, and a card mid-arc rotates its
/// session on purpose, so the id a stage's shell holds names a segment that
/// closed rotations ago. Resolution happens once, here, before any use — see
/// [`crate::session_identity`] for why this is a chokepoint rather than a
/// per-caller courtesy.
pub(crate) fn calling_session_id(
    subject: &str,
    session: Option<&str>,
) -> Result<crate::session_identity::Resolved, AppError> {
    crate::session_identity::resolve(subject, session)
        .map_err(|message| AppError::Exit1(session_cause(&message), message))
}

/// The machine cause of a session-addressed failure, read off the answer the
/// instances gave.
///
/// The instance answers `unknown_session` when the session is not its own —
/// bare from the walk, or as the trailing `(unknown_session)` token
/// [`crate::session_identity::resolve`] keeps on its sentence when every
/// instance said it — and the owner answers that no segment of the line is live when the session
/// it holds has not yet been recorded as seated. Both say the same thing to a
/// caller — the ledger does not know this session as live, yet — so both are
/// `unknown_session`. Anything else is the owner saying no on the merits.
fn session_cause(message: &str) -> &'static str {
    if message == "unknown_session"
        || message.ends_with("(unknown_session)")
        || message.contains("no segment of its line is live")
    {
        "unknown_session"
    } else {
        "session_refused"
    }
}

/// The session the server says it acted on, preferring its answer over
/// anything this process resolved or posted.
///
/// `/api/arc` re-resolves at its own door and names the segment it wrote
/// onto. Echoing the posted id instead is how a bind came to report success
/// about a session the server had deliberately not written.
fn answered_session(
    response: &serde_json::Value,
    resolved: &crate::session_identity::Resolved,
) -> String {
    response
        .get("session_id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| resolved.session_id.clone())
}

/// Say so when the verb landed somewhere other than where it was aimed.
///
/// A rotation is meant to be invisible to the work, but a receipt that hides
/// it leaves the reader with no way to tell a stale id from a live one — the
/// silence the whole workstream is about.
fn print_rotation_note(resolved: &crate::session_identity::Resolved, landed: &str) {
    if resolved.resolved && landed != resolved.posted {
        println!(
            "  (this shell holds {}, which has rotated — the verb landed on {landed})",
            resolved.posted
        );
    }
}

/// A refusal that names the session it is about.
///
/// The old text said only what the caller had asked for, so a reader could
/// not tell whether the verb had been aimed at a live card, at a segment two
/// rotations dead, or at nothing at all — which is the whole of why the
/// documented repair gesture read as a success. Every session-addressed arc
/// refusal now carries the **resolved** id and the ledger's word for it.
fn refuse(resolved: &crate::session_identity::Resolved, message: String) -> AppError {
    let cause = session_cause(&message);
    let state = resolved
        .state
        .as_deref()
        .unwrap_or("unknown to any instance");
    let mut out = format!("{message} (session {}, {state}", resolved.session_id);
    if resolved.rotated {
        out.push_str(&format!("; this shell holds {}", resolved.posted));
    }
    if let Some(line) = resolved.line_id.as_deref() {
        out.push_str(&format!("; line {line}"));
    }
    out.push(')');
    AppError::Exit1(cause, out)
}

fn run_bind(
    name: &str,
    project: Option<std::path::PathBuf>,
    session: Option<&str>,
    json: bool,
    quiet: bool,
) -> Result<(), AppError> {
    let session = calling_session_id("arc binding", session)?;
    let project = binding_project(project)?;
    let response = post_arc_api(serde_json::json!({
        "op": "bind",
        "tug_session_id": session.session_id,
        "project_dir": project.to_string_lossy(),
        "arc": name,
    }))
    .map_err(|e| refuse(&session, e))?;
    let bound = answered_session(&response, &session);
    if json {
        print_ok(
            "arc bind",
            serde_json::json!({
                "arc": name,
                "arc_id": response.get("arc_id"),
                "tug_session_id": bound,
            }),
        );
    } else if !quiet {
        println!("Bound session {bound} to arc '{name}'");
        print_rotation_note(&session, &bound);
    }
    Ok(())
}

/// Stop the arc running on this card, and keep the arc.
///
/// It runs from a terminal, so it reaches the card through the server: the
/// stop hands the card back, leaves the receipt every other stop leaves, and
/// records `arc-stop <stage> stopped by user`. `tugtool arc run <name>`
/// afterwards resumes through the ordinary `arc-resume` path.
///
/// Run by the model inside its own turn, it asks for the stop to land when
/// that turn ends: this process is part of the turn, so stopping now would
/// kill it and report the user's pause as a failure.
fn run_arc_stop(
    name: &str,
    project: Option<std::path::PathBuf>,
    session: Option<&str>,
    json: bool,
    quiet: bool,
) -> Result<(), AppError> {
    let in_turn = session.is_none() && crate::session_identity::called_by_the_engine();
    let session = calling_session_id("arc stop", session)?;
    let project = binding_project(project)?;
    let response = post_arc_api(serde_json::json!({
        "op": "arc_stop",
        "tug_session_id": session.session_id,
        "project_dir": project.to_string_lossy(),
        "arc": name,
        "in_turn": in_turn,
    }))
    .map_err(|e| refuse(&session, e))?;
    let stage = response
        .get("stage")
        .and_then(|s| s.as_str())
        .unwrap_or("its stage");
    let stopped = answered_session(&response, &session);
    let at_turn_end = response.get("at_turn_end").and_then(|v| v.as_bool()) == Some(true);
    if json {
        print_ok("arc stop", response);
    } else if at_turn_end {
        // Said even under `--quiet`: the stop waits on the caller doing it.
        println!("The arc on '{name}' stops when this turn ends. End your turn now.");
    } else if !quiet {
        println!("Stopped the arc on '{name}' in {stage} (session {stopped})");
        print_rotation_note(&session, &stopped);
        println!("Resume with tugtool arc run {name}");
    }
    Ok(())
}

/// Stop the arc because the stage met a decision that is not its to make.
///
/// The verb that replaced a mid-arc `AskUserQuestion`, and it is `arc
/// stop`'s twin on purpose: the same resolution, the same hand-back, the same
/// receipt path. What differs is the reason — `needs a decision` — and the
/// question, which becomes the arc's last note so the record and the card both
/// carry it. A stage that simply stopped would leave a person the whole of the
/// transcript to work out what it wanted.
fn run_arc_ask(paths: &Paths, args: AskArgs<'_>, json: bool, quiet: bool) -> Result<(), AppError> {
    let AskArgs {
        name,
        question,
        choices,
        does,
        recommend,
        found,
        guessed,
        tried,
        project,
        session,
    } = args;
    let arc = arc_repo_root()
        .ok()
        .and_then(|repo| ops::status_in(paths, &repo, name).ok());
    if let Some(arc) = &arc
        && let Some(refusal) = ask_over_red_refusal(&red_checks_of(paths, arc), tried)
    {
        return Err(AppError::Exit3("ask_over_red", refusal));
    }
    let session = asking_session(
        session,
        arc.as_ref().and_then(|a| a.bound_session.as_deref()),
    )?;
    let project = binding_project(project)?;
    let (labels, detail) = ask_decision(choices, does, recommend, found, guessed, tried)
        .map_err(|m| AppError::Exit3("ask_does", m))?;
    let response = post_arc_api(serde_json::json!({
        "op": "arc_ask",
        "tug_session_id": session.session_id,
        "project_dir": project.to_string_lossy(),
        "arc": name,
        "question": question,
        "choices": labels,
        "detail": detail,
    }))
    .map_err(|e| refuse(&session, e))?;
    let stage = response
        .get("stage")
        .and_then(|s| s.as_str())
        .unwrap_or("its stage");
    let stopped = answered_session(&response, &session);
    if json {
        print_ok("arc ask", response);
    } else if !quiet {
        println!("Stopped the arc on '{name}' in {stage} to ask (session {stopped})");
        println!("  {question}");
        for found in &detail.found {
            println!("  found: {found}");
        }
        for guess in &detail.guessed {
            println!("  guessed: {guess}");
        }
        if let Some(tried) = &detail.tried {
            println!("  tried: {tried}");
        }
        for label in &labels {
            let mark = if detail.recommended.as_ref() == Some(label) {
                " (recommended)"
            } else {
                ""
            };
            match detail.does_for(label) {
                Some(does) => println!("    · {label}{mark} — {does}"),
                None => println!("    · {label}{mark}"),
            }
        }
        print_rotation_note(&session, &stopped);
        println!("Resume with tugtool arc run {name} once it is answered");
    }
    Ok(())
}

/// What `arc ask` was given, as its command line spelled it.
struct AskArgs<'a> {
    name: &'a str,
    question: &'a str,
    choices: &'a [String],
    /// What each choice does, paired with `choices` by order.
    does: &'a [String],
    recommend: Option<&'a str>,
    found: &'a [String],
    guessed: &'a [String],
    tried: Option<&'a str>,
    project: Option<std::path::PathBuf>,
    session: Option<&'a str>,
}

/// Split the command line's choices into the labels the buttons wear and the
/// rest of the decision, trimmed, the way the server records them. The
/// `--does` pair with `--choice` by order, so a count that differs from the
/// choices' is refused rather than guessed at; the server validates the rest.
fn ask_decision(
    choices: &[String],
    does: &[String],
    recommend: Option<&str>,
    found: &[String],
    guessed: &[String],
    tried: Option<&str>,
) -> Result<(Vec<String>, tugarc_core::AskDetail), String> {
    if !does.is_empty() && does.len() != choices.len() {
        return Err(format!(
            "arc ask was given {} --does for {} --choice; give one per choice, in the same \
             order (\"\" for one left undescribed), or none",
            does.len(),
            choices.len()
        ));
    }
    let trimmed = |s: &str| Some(s.trim().to_owned()).filter(|s| !s.is_empty());
    let labels: Vec<String> = choices.iter().map(|c| c.trim().to_owned()).collect();
    let does = labels
        .iter()
        .zip(does)
        .filter_map(|(label, what)| trimmed(what).map(|what| (label.clone(), what)))
        .collect();
    let detail = tugarc_core::AskDetail {
        does,
        recommended: recommend.and_then(trimmed),
        found: found.iter().filter_map(|f| trimmed(f)).collect(),
        guessed: guessed.iter().filter_map(|g| trimmed(g)).collect(),
        tried: tried.and_then(trimmed),
    };
    Ok((labels, detail))
}

/// The doctrine's line an ask over a red quotes, verbatim.
const NEVER_ASK_OVER_A_RED: &str = "Never ask whether to fix a red the step surfaced. A failing test has three endings and fixing the code is the default one";

/// The refusal an ask over a red earns, or `None` when the ask may go ahead:
/// no check is red at the arc's head, or the ask says what was tried. The
/// text of `tried` is required and never judged — its work is to interrupt
/// the stage at the moment it would ask, and make it say what it tried.
fn ask_over_red_refusal(red: &[String], tried: Option<&str>) -> Option<String> {
    if red.is_empty() || tried.is_some_and(|t| !t.trim().is_empty()) {
        return None;
    }
    let checks = red
        .iter()
        .map(|c| format!("`{c}`"))
        .collect::<Vec<_>>()
        .join(", ");
    Some(format!(
        "the arc's last verify at its head is red ({checks}), and an ask over a red must say \
         what was tried. The doctrine: \"{NEVER_ASK_OVER_A_RED}.\" A red inherited from the base \
         is the arc's too. Fix it as ordinary rounds; if no fix exists, ask again with \
         --tried \"<what was attempted>\"."
    ))
}

/// The checks left red at the arc's head, read from the test ledger a verify
/// records its checks into. Advisory reading: no ledger, no head, or a read
/// that fails is no red.
fn red_checks_of(paths: &Paths, arc: &ops::ArcStatus) -> Vec<String> {
    let ledger = &paths.test_results_db;
    if !ledger.is_file() {
        return Vec::new();
    }
    // An arc with no branch has no head a verify could have recorded against.
    let (Some(worktree), Some(branch)) = (&arc.worktree, &arc.branch) else {
        return Vec::new();
    };
    let Some(head) = tugcore::git_command()
        .arg("-C")
        .arg(worktree)
        .args(["rev-parse", branch])
        .output()
        .ok()
        .filter(|out| out.status.success())
        .map(|out| String::from_utf8_lossy(&out.stdout).trim().to_string())
    else {
        return Vec::new();
    };
    tugtool_core::test_ledger::open_ledger(ledger)
        .and_then(|conn| {
            tugtool_core::test_ledger::red_checks_at(&conn, std::path::Path::new(worktree), &head)
        })
        .unwrap_or_default()
}

/// The session an ask speaks for. `--session` names it outright; otherwise
/// the calling shell's, unless the arc is bound to a seat that is not the
/// shell's — a stage's shell can carry an id the arc has since rotated off —
/// in which case the bound seat, so a stage never has to pass `--session`.
fn asking_session(
    session: Option<&str>,
    bound: Option<&str>,
) -> Result<crate::session_identity::Resolved, AppError> {
    if session.is_some() {
        return calling_session_id("arc ask", session);
    }
    match (calling_session_id("arc ask", None), bound) {
        (Ok(calling), Some(bound)) if !calling.keys().iter().any(|k| k == bound) => {
            calling_session_id("arc ask", Some(bound))
        }
        (Err(_), Some(bound)) => calling_session_id("arc ask", Some(bound)),
        (calling, _) => calling,
    }
}

/// Answer a stopped arc's question and resume it — the receipt's choice and
/// Reply buttons, from a terminal.
///
/// The server writes the answer and then the resume, in that order, behind
/// every refusal a resume makes, so a refused answer leaves nothing on the
/// record ([B06]).
fn run_arc_answer(
    name: &str,
    answer: &str,
    project: Option<std::path::PathBuf>,
    session: Option<&str>,
    json: bool,
    quiet: bool,
) -> Result<(), AppError> {
    let session = calling_session_id("arc answer", session)?;
    let project = binding_project(project)?;
    let response = post_arc_api(serde_json::json!({
        "op": "arc_answer",
        "tug_session_id": session.session_id,
        "project_dir": project.to_string_lossy(),
        "arc": name,
        "answer": answer,
    }))
    .map_err(|e| refuse(&session, e))?;
    let seated = answered_session(&response, &session);
    if json {
        print_ok("arc answer", response);
    } else if !quiet {
        println!("Answered the arc on '{name}': {}", answer.trim());
        println!("Session {seated} is bound to it; it resumes when this turn ends.");
        print_rotation_note(&session, &seated);
    }
    Ok(())
}

/// Leave a stopped arc stopped — the receipt's Keep Stopped, from a terminal.
fn run_arc_keep_stopped(
    name: &str,
    project: Option<std::path::PathBuf>,
    session: Option<&str>,
    json: bool,
    quiet: bool,
) -> Result<(), AppError> {
    let session = calling_session_id("arc keep-stopped", session)?;
    let project = binding_project(project)?;
    let response = post_arc_api(serde_json::json!({
        "op": "arc_keep_stopped",
        "tug_session_id": session.session_id,
        "project_dir": project.to_string_lossy(),
        "arc": name,
    }))
    .map_err(|e| refuse(&session, e))?;
    if json {
        print_ok("arc keep-stopped", response);
    } else if !quiet {
        println!("Left the arc on '{name}' stopped");
        println!("Resume with tugtool arc run {name} when you want it to go on");
    }
    Ok(())
}

/// Answer "which session would this bind land on, and what does the ledger
/// call it" — and write nothing.
///
/// The dry run is a **read**, which is why it exists. A session that wants to
/// know whether its frozen `$TUG_SESSION_ID` still names anything had, until
/// now, exactly one way to find out: bind, and read the receipt. That is a
/// write standing in for a question, and it is the gesture the postmortem
/// found succeeding in both failure modes.
///
/// It resolves through the same chokepoint the real bind does, so the answer
/// is the answer — not a second implementation that could drift from it. The
/// arc name is echoed but never looked up: what would be written is a
/// property of the session, and refusing here for an unknown arc would make
/// the read fail where the write would have.
fn run_bind_dry_run(
    name: &str,
    session: Option<&str>,
    json: bool,
    quiet: bool,
) -> Result<(), AppError> {
    let resolved = calling_session_id("arc binding", session)?;
    let state = resolved
        .state
        .as_deref()
        .unwrap_or("unknown to any instance");
    if json {
        print_ok(
            "arc bind",
            serde_json::json!({
                "arc": name,
                "dry_run": true,
                "posted_session_id": resolved.posted,
                "tug_session_id": resolved.session_id,
                "state": resolved.state,
                "line_id": resolved.line_id,
                "rotated": resolved.rotated,
                "resolved": resolved.resolved,
            }),
        );
    } else if !quiet {
        println!("Would bind session {} to arc '{name}'", resolved.session_id);
        println!("  State: {state}");
        if let Some(line) = resolved.line_id.as_deref() {
            println!("  Line: {line}");
        }
        if resolved.rotated {
            println!(
                "  (this shell holds {}, which has rotated)",
                resolved.posted
            );
        }
        if !resolved.resolved {
            println!(
                "  (no live instance answered, so this is the id in the environment, unexpanded)"
            );
        }
        println!("Nothing was written.");
    }
    Ok(())
}

/// What became of a verb's attempt to claim the arc for its session.
///
/// Three outcomes, and the whole point is that the third is not the other two.
/// A run with no session and a run with no instance genuinely have nothing to
/// claim, and never had. A run that *had* both and was told no is a claim that
/// did not happen on a machine that could have made it — and that used to be a
/// stderr warning on an exit-0 run, so the caller was told the verb worked.
enum Claim {
    /// No calling session — a headless run, a fixture, a plain terminal.
    NoSession,
    /// No live Tug instance to hold the fact. A binding lives in the ledger,
    /// not in the worktree, so there is nowhere to put it.
    NoInstance,
    /// The calling session works a different checkout. A session may only bind
    /// an arc in its own project (`arc_api::bind`), so this claim was never
    /// this session's to make — the same kind of no-op as having no session at
    /// all, reached from the other direction. The ordinary shape is a CLI
    /// fixture creating a scratch arc in a temp repo from inside a card.
    OtherProject,
    /// A refusal this side cannot classify, because the instance is older than
    /// the `project_dir` the resolve now answers with. Warned about, not
    /// failed on: a claim that may not have been this session's to make is not
    /// evidence that a claim was lost, and refusing to install a build until
    /// the app restarts is the version-skew mistake W1 already paid for.
    Unclassified(String),
    /// Bound, onto the segment the server named.
    Claimed(String),
    /// A session and an instance were both there, and the bind was refused.
    Refused(String),
}

impl Claim {
    /// The JSON half every claiming verb merges into its own outcome, so a
    /// script reads what happened rather than inferring it from an exit code.
    fn as_json(&self) -> serde_json::Value {
        match self {
            Claim::Claimed(session) => serde_json::json!({
                "claimed": true,
                "claimed_by": session,
            }),
            Claim::NoSession => serde_json::json!({
                "claimed": false,
                "claim_skipped": "no calling session",
            }),
            Claim::NoInstance => serde_json::json!({
                "claimed": false,
                "claim_skipped": "no running Tug instance",
            }),
            Claim::OtherProject => serde_json::json!({
                "claimed": false,
                "claim_skipped": "the calling session works another checkout",
            }),
            Claim::Unclassified(detail) | Claim::Refused(detail) => serde_json::json!({
                "claimed": false,
                "claim_error": detail,
            }),
        }
    }

    /// The refusal, when the claim is one the verb must fail on — and, on the
    /// way past, the stderr warning for the one it must not.
    fn refusal(&self, name: &str) -> Option<String> {
        match self {
            Claim::Refused(detail) => Some(format!(
                "could not bind this session to arc '{name}': {detail}. The arc is on disk and \
                 the work can go on, but nothing records who is doing it — `tugtool arc bind \
                 {name}` once the refusal above is dealt with, or `--dry-run` to see which \
                 session this shell resolves to"
            )),
            Claim::Unclassified(detail) => {
                eprintln!("warning: could not bind this session to arc '{name}': {detail}");
                None
            }
            _ => None,
        }
    }
}

/// Say that the calling session is working this arc.
///
/// **The verbs that start or resume work on an arc call this** — `create` and
/// `step start` — because a run that resumes an existing plan never creates
/// one, and leaving the claim to whoever remembered to type `arc bind` is the
/// same mistake [D147] removed from the join's other end. `commit` is
/// deliberately not among them: see the note there. An arc whose worker
/// nobody recorded shows no worker on its Arcs card row, on the session masthead or
/// in the shade, and — since the wheel drives only bound arcs — is never
/// carried on to its audit at all.
///
/// Two of the three no-ops are real and stay silent: there is nothing to claim
/// without a calling session, and nowhere to put it without a live instance.
/// A **refusal** is neither, and the caller is handed it rather than a warning
/// on an otherwise-successful run.
fn claim_arc(name: &str) -> Claim {
    if !crate::session_identity::have_calling_session() {
        return Claim::NoSession;
    }
    if !any_live_instance() {
        return Claim::NoInstance;
    }
    let resolved = match crate::session_identity::resolve("arc binding", None) {
        Ok(resolved) => resolved,
        Err(detail) => return Claim::Refused(detail),
    };
    let project = match binding_project(None) {
        Ok(project) => project,
        Err(detail) => return Claim::Refused(detail),
    };
    // Skip a claim that was never this session's to make, before making it.
    // A session may only bind an arc in its own checkout, and a mismatch here
    // is not a claim that failed — it is one that never applied.
    match same_checkout(resolved.project_dir.as_deref(), &project) {
        Some(false) => return Claim::OtherProject,
        Some(true) => {}
        // An instance older than the `project_dir` field cannot be asked, so
        // the attempt goes ahead and a refusal from it is warned about rather
        // than failed on.
        None => {
            return match run_bind_reporting_as(&resolved, &project, name) {
                Ok(session) => Claim::Claimed(session),
                Err(detail) => Claim::Unclassified(detail),
            };
        }
    }
    match run_bind_reporting_as(&resolved, &project, name) {
        Ok(session) => Claim::Claimed(session),
        Err(detail) => Claim::Refused(detail),
    }
}

/// Whether the session's checkout and the arc's are the same one — or `None`
/// when there is no way to tell.
///
/// The two spellings come from different processes and may differ by
/// symlink (`/var` against `/private/var` is the everyday case), so both are
/// canonicalized before they are compared. A canonicalization that fails
/// answers `None` rather than guessing: the caller downgrades an unknown to
/// "attempt and warn", which is what it did before the field existed, so a bad
/// guess here can only ever lose a refusal it never used to make.
fn same_checkout(session_project: Option<&str>, arc_project: &std::path::Path) -> Option<bool> {
    let session_project = session_project?;
    let canonical = |path: &std::path::Path| std::fs::canonicalize(path).ok();
    let session = canonical(std::path::Path::new(session_project))?;
    let arc = canonical(arc_project)?;
    Some(session == arc)
}

/// Whether any Tug instance is running to hold a binding.
///
/// The same registry read `post_instance_api` opens with. Asked separately so
/// "nobody is running" can be told apart from "somebody said no" without
/// matching on the text of an error message.
fn any_live_instance() -> bool {
    if let Ok(Some(_)) = std::env::current_dir()
        .map_err(|_| ())
        .and_then(|cwd| tugcore::registry::find_for_cwd(&cwd).map_err(|_| ()))
    {
        return true;
    }
    !tugcore::registry::list_live()
        .unwrap_or_default()
        .is_empty()
}

/// The bind a claim makes: silent on success, and it answers with the segment
/// the server wrote onto rather than printing it. The session and the project
/// are resolved by the caller, which needed both to decide whether to make the
/// attempt at all.
fn run_bind_reporting_as(
    session: &crate::session_identity::Resolved,
    project: &std::path::Path,
    name: &str,
) -> Result<String, String> {
    let response = post_arc_api(serde_json::json!({
        "op": "bind",
        "tug_session_id": session.session_id,
        "project_dir": project.to_string_lossy(),
        "arc": name,
    }))
    .map_err(|e| refuse(session, e).message().to_string())?;
    Ok(answered_session(&response, session))
}

fn run_unbind(
    project: Option<std::path::PathBuf>,
    session: Option<&str>,
    json: bool,
    quiet: bool,
) -> Result<(), AppError> {
    let session = calling_session_id("arc binding", session)?;
    let _project = binding_project(project)?;
    let response = post_arc_api(serde_json::json!({
        "op": "unbind",
        "tug_session_id": session.session_id,
    }))
    .map_err(|e| refuse(&session, e))?;
    let unbound = answered_session(&response, &session);
    if json {
        print_ok(
            "arc unbind",
            serde_json::json!({ "tug_session_id": unbound }),
        );
    } else if !quiet {
        println!("Unbound session {unbound} from its arc");
        print_rotation_note(&session, &unbound);
    }
    Ok(())
}

/// Which gesture ended an arc.
///
/// `arc_gone` is the teardown of *any* ending — a discard and both join paths
/// broadcast it — so the server is told which one happened and the card can
/// say the truth rather than the discard's story about a join.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ArcGone {
    Discarded,
    Joined,
}

impl ArcGone {
    fn as_str(&self) -> &'static str {
        match self {
            ArcGone::Discarded => "discarded",
            ArcGone::Joined => "joined",
        }
    }
}

/// The `arc_gone` request body, as one value the broadcast sends to every
/// live instance.
fn arc_gone_body(project: &std::path::Path, arc_id: &str, reason: ArcGone) -> serde_json::Value {
    serde_json::json!({
        "op": "arc_gone",
        "project_dir": project.to_string_lossy(),
        "arc_id": arc_id,
        "reason": reason.as_str(),
    })
}

/// Tell every live instance that an arc is gone, so its bindings and its
/// authored draft are swept ([P05]).
///
/// Best-effort by design: a landing must never fail because no instance was
/// listening. Broadcast rather than try-until-owned — any instance may hold
/// bindings to the dead arc.
///
/// `reason` is the gesture that ended the arc. A typed one rather than a
/// word, because there is exactly one way to get this wrong — naming the other
/// gesture — and a `&str` would let a call site spell it.
/// This is the teardown of *any* ending, not the discard's alone, and a card
/// whose stage was seated on the arc is told which one happened. A card that
/// said "arc discarded" when the user had just joined their work would be
/// worse than the silence it replaces.
///
/// `arc_id` is the owner key the caller captured **before** the landing.
/// `git branch -D` takes the branch's config with it, so a key resolved after
/// the verb returns is the legacy form and matches none of the id-keyed rows
/// this sweep exists to remove ([L23], Risk R02).
fn broadcast_arc_gone(project: &std::path::Path, arc_id: &str, reason: ArcGone) {
    let body = arc_gone_body(project, arc_id, reason);
    let live = tugcore::registry::list_live().unwrap_or_default();
    if live.is_empty() {
        // Nothing is running, so nothing holds a binding to sweep — not a
        // condition worth a warning.
        return;
    }
    let mut reached = false;
    for instance in live {
        let url = format!("http://127.0.0.1:{}/api/arc", instance.tugcast_port);
        if ureq::post(&url).send_json(body.clone()).is_ok() {
            reached = true;
        }
    }
    if !reached {
        eprintln!(
            "warning: no running Tug instance was told that arc '{}' is gone; \
             its bindings clear lazily on the next read",
            arc_id
        );
    }
}

/// The list `--json` payload — `{ "arcs": [...] }`.
#[derive(Serialize)]
struct ListPayload {
    arcs: Vec<tugarc_core::ArcListItem>,
}

/// The project's `[tugtool.arc]` declarations, as one payload.
///
/// Every key is `null` when undeclared rather than absent, so a consumer reads
/// the same fields whatever the project says.
#[derive(Serialize)]
struct SurfacePayload {
    name: String,
    paths: Vec<String>,
    check: Vec<tugtool_core::config::Check>,
    checked_by: Vec<String>,
}

#[derive(Serialize)]
struct ConfigPayload {
    surfaces: Vec<SurfacePayload>,
    build: Option<String>,
    post_create: Vec<String>,
    doctrine: Vec<String>,
    laws: Vec<String>,
    devise_model: Option<String>,
    review_model: Option<String>,
    implement_model: Option<String>,
    audit_model: Option<String>,
    codex: tugtool_core::config::StageModels,
    implement_compact_tokens: Option<u64>,
    implement_yield_share: Option<f64>,
    implement_backstop_share: Option<f64>,
    idle_settle_secs: Option<u64>,
    /// Tables the project still declares that nothing reads any more, each
    /// with what replaced it.
    ignored: Vec<String>,
}

impl ConfigPayload {
    fn of(config: tugtool_core::config::TugConfig) -> Self {
        let ignored = config.retired_spikes.map(|_| {
            "[tugtool.spikes] is retired and ignored: a spike is a record now (`tugtool spike list`), so the table can be deleted".to_string()
        });
        let arc = config.arc;
        ConfigPayload {
            ignored: ignored.into_iter().collect(),
            surfaces: arc
                .surfaces
                .into_iter()
                .map(|s| SurfacePayload {
                    name: s.name,
                    paths: s.paths,
                    check: s.check,
                    checked_by: s.checked_by,
                })
                .collect(),
            build: arc.build,
            post_create: arc.post_create,
            doctrine: arc.doctrine,
            laws: arc.laws,
            devise_model: arc.devise_model,
            review_model: arc.review_model,
            implement_model: arc.implement_model,
            audit_model: arc.audit_model,
            codex: arc.codex,
            implement_compact_tokens: arc.implement_compact_tokens,
            implement_yield_share: arc.implement_yield_share,
            implement_backstop_share: arc.implement_backstop_share,
            idle_settle_secs: arc.idle_settle_secs,
        }
    }
}

/// Read the declarations the run's ending and the build offer consume.
///
/// The project root is the standard `.tugtool/` upward walk, so from an arc
/// worktree this reads the worktree's own committed copy — the copy the run is
/// about. A missing config file is the all-undeclared state, not an error.
fn run_config(json: bool, quiet: bool) -> Result<(), AppError> {
    let root = tugtool_core::config::find_project_root().map_err(|e| e.to_string())?;
    let config =
        tugtool_core::config::Config::load_from_project(&root).map_err(|e| e.to_string())?;
    let payload = ConfigPayload::of(config.tugtool);

    if json {
        print_ok("arc config", &payload);
    } else if !quiet {
        let undeclared = "(not declared)";
        if payload.surfaces.is_empty() {
            println!("surfaces:     (none declared)");
        } else {
            for surface in &payload.surfaces {
                let checks = if !surface.checked_by.is_empty() {
                    format!("checked by {}", surface.checked_by.join(", "))
                } else if surface.check.is_empty() {
                    "claimed, unchecked".to_string()
                } else if surface.check.len() == 1 {
                    "1 check".to_string()
                } else {
                    format!("{} checks", surface.check.len())
                };
                println!(
                    "surface:      {}  {}  ({})",
                    surface.name,
                    surface.paths.join(" "),
                    checks
                );
            }
        }
        println!(
            "build:        {}",
            payload.build.as_deref().unwrap_or(undeclared)
        );
        if payload.post_create.is_empty() {
            println!("post_create:  {}", undeclared);
        } else {
            println!("post_create:  {}", payload.post_create.join("; "));
        }
        if payload.doctrine.is_empty() {
            println!("doctrine:     {}", undeclared);
        } else {
            println!("doctrine:     {}", payload.doctrine.join(" "));
        }
        if payload.laws.is_empty() {
            println!("laws:         {}", undeclared);
        } else {
            println!("laws:         {}", payload.laws.join(" "));
        }
        println!(
            "devise_model:    {}",
            payload.devise_model.as_deref().unwrap_or(undeclared)
        );
        println!(
            "review_model:    {}",
            payload.review_model.as_deref().unwrap_or(undeclared)
        );
        println!(
            "implement_model: {}",
            payload.implement_model.as_deref().unwrap_or(undeclared)
        );
        println!(
            "audit_model:     {}",
            payload.audit_model.as_deref().unwrap_or(undeclared)
        );
        for (key, model) in [
            ("devise_model", &payload.codex.devise_model),
            ("review_model", &payload.codex.review_model),
            ("implement_model", &payload.codex.implement_model),
            ("audit_model", &payload.codex.audit_model),
        ] {
            println!(
                "codex.{:<17}{}",
                format!("{key}:"),
                model.as_deref().unwrap_or(undeclared)
            );
        }
        match payload.implement_compact_tokens {
            Some(tokens) => println!("implement_compact_tokens: {}", tokens),
            None => println!(
                "implement_compact_tokens: {} (defaults to {})",
                undeclared,
                tugtool_core::config::IMPLEMENT_COMPACT_TOKENS_DEFAULT
            ),
        }
        match payload.implement_yield_share {
            Some(share) => println!("implement_yield_share: {}", share),
            None => println!(
                "implement_yield_share: {} (defaults to {})",
                undeclared,
                tugtool_core::config::IMPLEMENT_YIELD_SHARE_DEFAULT
            ),
        }
        match payload.implement_backstop_share {
            Some(share) => println!("implement_backstop_share: {}", share),
            None => println!(
                "implement_backstop_share: {} (defaults to {})",
                undeclared,
                tugtool_core::config::IMPLEMENT_BACKSTOP_SHARE_DEFAULT
            ),
        }
        match payload.idle_settle_secs {
            Some(secs) => println!("idle_settle_secs: {}", secs),
            None => println!(
                "idle_settle_secs: {} (defaults to {})",
                undeclared,
                tugtool_core::config::IDLE_SETTLE_SECS_DEFAULT
            ),
        }
        for line in &payload.ignored {
            println!("ignored:      {line}");
        }
    }
    Ok(())
}

fn run_list(paths: &Paths, json: bool, quiet: bool) -> Result<(), AppError> {
    let repo = arc_repo_root()?;
    let items = ops::list_in(paths, &repo)?;
    if json {
        print_ok("arc list", ListPayload { arcs: items });
    } else if !quiet {
        if items.is_empty() {
            println!("No arcs found");
        } else {
            for item in &items {
                match &item.base_branch {
                    // A branched arc: base, rounds, worktree.
                    Some(base) => {
                        println!("{} (active, {} rounds)", item.name, item.round_count);
                        match &item.worktree {
                            Some(worktree) => println!("  Worktree: {}", worktree),
                            None => println!("  Worktree: (missing)"),
                        }
                        println!("  Base: {}", base);
                    }
                    // A paperwork arc: documents and nothing else. Saying
                    // "no branch yet" is the whole point of listing it — a
                    // row that read like the one above would trade one
                    // silence for a lie.
                    None => {
                        println!("{} (paperwork, no branch yet)", item.name);
                        println!("  Documents: {}", document_words(item));
                    }
                }
            }
        }
    }
    Ok(())
}

/// Which documents a paperwork arc holds, in lifecycle order — the one fact
/// that says a briefed arc from a planned one, and the only thing the text
/// rendering has to say about a row with no branch. An arc-named directory
/// with no document is not listed at all, so the empty case cannot arise;
/// `(none)` is there so a future filter change cannot print a bare label.
fn document_words(item: &ops::ArcListItem) -> String {
    let Some(documents) = &item.documents else {
        return "(none)".to_string();
    };
    let mut words = Vec::new();
    if documents.brief.is_some() {
        words.push("brief");
    }
    if documents.plan.is_some() {
        words.push("plan");
    }
    if documents.tasks.is_some() {
        words.push("tasks");
    }
    if words.is_empty() {
        return "(none)".to_string();
    }
    words.join(", ")
}

/// What `tugtool arc show` was asked.
struct ShowArgs<'a> {
    name: &'a str,
    created: Option<&'a str>,
    document: Option<&'a str>,
    project: Option<&'a Path>,
}

/// `arc show`: a live branch answers through [`ops::show_in`]; anything else,
/// or any ask pinned to a generation with `--created`, answers from the
/// arc's record through [`tugarc_core::show_record_in`].
fn run_show(paths: &Paths, args: &ShowArgs, json: bool, quiet: bool) -> Result<(), AppError> {
    let repo = match args.project {
        Some(dir) => tugtool_core::worktree::find_repo_root_from(dir)
            .map_err(|e| ArcError::Refused(e.to_string()))?,
        None => arc_repo_root()?,
    };
    let name = args.name;
    let live = match args.created {
        Some(_) => None,
        None => match ops::show_in(paths, &repo, name) {
            Ok(live) => Some(live),
            Err(ArcError::NotFound { .. }) => None,
            Err(e) => return Err(e.into()),
        },
    };

    let Some(data) = live else {
        let record = tugarc_core::show_record_in(paths, &repo, name, args.created)?;
        if let Some(kind) = args.document {
            let doc = record
                .document(kind)
                .ok_or_else(|| no_document(name, kind))?;
            return print_document(Path::new(&doc.path), name, kind);
        }
        if json {
            print_ok("arc show", &record);
        } else if !quiet {
            print_record(&record);
        }
        return Ok(());
    };

    if let Some(kind) = args.document {
        let path = ops::documents_dir(&repo, name).join(format!("{kind}.md"));
        return print_document(&path, name, kind);
    }
    if json {
        print_ok("arc show", &data);
    } else if !quiet {
        println!("Arc: {}", data.name);
        if let Some(desc) = &data.description {
            println!("Description: {}", desc);
        }
        println!("Status: {}", data.status);
        println!("Branch: {}", data.branch);
        println!("Worktree: {}", data.worktree);
        println!("Base: {}", data.base_branch);
        let log = std::fs::read_to_string(tugtool_core::paths::arc_log_path_at(paths, &repo))
            .unwrap_or_default();
        if let Some(sketch) = tugarc_core::generation_sketch_id(&log, name) {
            println!("Sketch: {sketch}");
        }
        if let Some(has_changes) = data.uncommitted_changes {
            println!(
                "Uncommitted changes: {}",
                if has_changes { "yes" } else { "no" }
            );
        }
        println!("\nRounds ({}):", data.rounds.len());
        for round in &data.rounds {
            println!("  {} {}", round.commit_hash, round.started_at);
            if !round.summary.is_empty() {
                println!("    {}", round.summary);
            }
        }
        print_steps(&data.steps);
    }
    Ok(())
}

/// `arc '<name>' has no <kind>`, shaped as an arc that is not there.
fn no_document(name: &str, kind: &str) -> AppError {
    AppError::Exit2("arc_not_found", format!("arc '{name}' has no {kind}"))
}

/// Write a document's bytes to stdout, unmodified.
fn print_document(path: &Path, name: &str, kind: &str) -> Result<(), AppError> {
    use std::io::Write;
    let bytes = std::fs::read(path).map_err(|_| no_document(name, kind))?;
    let mut out = std::io::stdout().lock();
    out.write_all(&bytes)
        .and_then(|()| out.flush())
        .map_err(|e| AppError::Exit1("io_failed", e.to_string()))
}

/// The text form of an arc answered from its record.
fn print_record(record: &tugarc_core::RecordShowOutcome) {
    println!("Arc: {}", record.name);
    println!("Status: {}", record.status);
    if let Some(created) = &record.created {
        println!("Created: {created}");
    }
    if let Some(ended) = &record.ended_at {
        println!("Ended: {ended}");
    }
    if let Some(sha) = &record.join_sha {
        println!("Join commit: {sha}");
    }
    if let Some(sketch) = &record.sketch_id {
        println!("Sketch: {sketch}");
    }
    if !record.documents_kept {
        if record.status == "joined" {
            println!("Documents: none kept (joined before documents were archived)");
        } else {
            println!("Documents: none kept");
        }
        return;
    }
    println!("Documents:");
    for doc in &record.documents {
        println!("  {}  {}", doc.kind, doc.path);
    }
    print_steps(&record.steps);
}

/// An arc's steps, one line each, under a count. Nothing for an arc with none.
fn print_steps(steps: &[tugarc_core::RecordStep]) {
    if steps.is_empty() {
        return;
    }
    println!("\nSteps ({}):", steps.len());
    for (i, step) in steps.iter().enumerate() {
        println!("  {}. [{}] {}", i + 1, step.status, step.title);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The command line's choices split into the buttons' labels and the rest
    /// of the decision, trimmed, with a blank part dropped.
    #[test]
    fn an_asks_command_line_becomes_labels_and_a_decision() {
        let choices = vec![
            " per-host ".to_string(),
            "per-request".to_string(),
            "neither".to_string(),
        ];
        let does = vec![
            " one cache a host ".to_string(),
            String::new(),
            "  ".to_string(),
        ];
        let (labels, detail) = ask_decision(
            &choices,
            &does,
            Some(" per-host"),
            &["read twice".to_string(), " ".to_string()],
            &["the second read is slow".to_string()],
            Some("  "),
        )
        .expect("one --does per choice");
        assert_eq!(labels, vec!["per-host", "per-request", "neither"]);
        assert_eq!(
            detail,
            tugarc_core::AskDetail {
                does: vec![("per-host".to_string(), "one cache a host".to_string())],
                recommended: Some("per-host".to_string()),
                found: vec!["read twice".to_string()],
                guessed: vec!["the second read is slow".to_string()],
                tried: None,
            }
        );
        let refused = ask_decision(&choices, &does[..1], None, &[], &[], None)
            .expect_err("one --does for three choices is not a pairing");
        assert!(refused.contains("1 --does for 3 --choice"), "{refused}");
    }

    /// An ask over a red is refused until it says what was tried; with no red
    /// at the head, or with an attempt stated, it goes ahead.
    #[test]
    fn an_ask_over_a_red_needs_a_stated_attempt() {
        let red = vec!["cd tugdeck && bunx tsc --noEmit".to_string()];
        let refusal = ask_over_red_refusal(&red, None).expect("a red with no attempt refuses");
        assert!(
            refusal.contains(NEVER_ASK_OVER_A_RED),
            "quotes the doctrine: {refusal}"
        );
        assert!(
            refusal.contains("`cd tugdeck && bunx tsc --noEmit`"),
            "{refusal}"
        );
        assert!(refusal.contains("--tried"), "{refusal}");
        assert!(
            ask_over_red_refusal(&red, Some("   ")).is_some(),
            "a blank attempt is no attempt"
        );
        assert_eq!(
            ask_over_red_refusal(&red, Some("reversed the diff; still red")),
            None
        );
        assert_eq!(ask_over_red_refusal(&[], None), None, "no red, no refusal");
    }

    /// Every check this project's own surface table declares wraps the way
    /// the hook would wrap it typed by hand: a known runner under `test run`
    /// with the suite and kind the table gives it, a `just` recipe that
    /// reports itself left as declared.
    #[test]
    fn verify_wraps_this_projects_surface_checks_as_the_hook_would() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
        let config = tugtool_core::config::Config::load_from_project(&root).unwrap();
        let wrap = verify_wrapper(&root);
        let mut seen = std::collections::BTreeMap::new();
        for surface in &config.tugtool.arc.surfaces {
            for check in &surface.check {
                seen.insert(check.run.clone(), wrap(&check.run));
            }
        }
        assert!(!seen.is_empty(), "the project declares checks");
        for (check, wrapped) in &seen {
            if check.contains("just ") {
                assert_eq!(wrapped, check, "a recipe reports itself and is left alone");
            } else {
                assert!(
                    wrapped.contains(" test run --suite "),
                    "a runner is wrapped: {check} → {wrapped}"
                );
                assert!(
                    wrapped.ends_with(&format!("-- {}", check.rsplit("&& ").next().unwrap())),
                    "the declared command runs after the `--`: {wrapped}"
                );
                assert!(
                    !wrapped.contains("TUG_TOOL_USE_ID"),
                    "the child inherits the call id; nothing is exported: {wrapped}"
                );
            }
        }
        let expect = |check: &str, suite: &str, kind: &str| {
            let wrapped = &seen[check];
            assert!(
                wrapped.contains(&format!("--suite {suite} --kind {kind} ")),
                "{check} → {wrapped}"
            );
        };
        expect(
            "cd tugrust && cargo clippy --workspace --all-targets -- -D warnings",
            "cargo",
            "cargo",
        );
        expect("cd tugrust && cargo nextest run", "rust", "nextest");
        expect("cd tugdeck && bunx tsc --noEmit", "tsc", "tsc");
        expect("cd tugdeck && bunx vite build", "vite", "vite");
        expect("cd tugcode && bunx tsc --noEmit", "tsc", "tsc");
        // The deck surface runs its bun suites through the two halves of
        // `just test-ts`, each of which reports itself; a bare `bun test`
        // typed by hand still wraps as the hook would.
        for recipe in ["just test-ts-deck", "just test-ts-rest"] {
            assert!(
                seen.contains_key(recipe),
                "the deck runs its suites through the recipe {recipe}"
            );
        }
        let bun = wrap("cd tugdeck && bun test");
        assert!(
            bun.contains("--suite tugdeck --kind bun ") && bun.ends_with("-- bun test"),
            "cd tugdeck && bun test → {bun}"
        );
    }

    /// A git failure's code names a lock another process holds, so a caller
    /// that retries contention reads a code instead of git's prose.
    #[test]
    fn a_held_git_lock_is_named_apart_from_other_git_failures() {
        let git = |stderr: &str| {
            AppError::from(ArcError::Git {
                what: "commit".into(),
                args: vec![],
                stderr: stderr.into(),
            })
            .code()
        };
        assert_eq!(
            git("fatal: Unable to create '/r/.git/index.lock': File exists."),
            Some("git_index_locked")
        );
        assert_eq!(
            git("error: cannot lock ref 'refs/heads/tugarc/x'"),
            Some("git_lock_held")
        );
        assert_eq!(
            git("error: could not lock config file .git/config"),
            Some("git_lock_held")
        );
        assert_eq!(git("fatal: bad revision 'nope'"), Some("git_failed"));
    }

    // ── the exit-code table ────────────────────────────────────────────────

    /// Each row of the table, carried through `AppError` the way `dispatch`
    /// reads it: the code it exits with, and the engine's sentence unchanged.
    fn exits(e: ArcError) -> (u8, String) {
        let code = exit_code_for(&e);
        let words = e.to_string();
        let app = AppError::from(e);
        assert_eq!(app.exit_code(), code, "AppError keeps the table's code");
        assert_eq!(app.message(), words, "and the engine's sentence");
        (code, words)
    }

    #[test]
    fn a_name_the_validator_refuses_is_a_usage_error() {
        let refused = tugarc_core::validate_arc_name("join").unwrap_err();
        assert_eq!(exits(ArcError::InvalidName(refused)).0, 2);
    }

    /// The shell's own name check is the same refusal, so it exits the same
    /// way: `arc documents` validates before it touches anything.
    #[test]
    fn arc_documents_refuses_an_invalid_name_as_a_usage_error() {
        let err = run_documents("join", false, false, false, true).unwrap_err();
        assert_eq!(err.exit_code(), 2, "{}", err.message());
    }

    #[test]
    fn an_arc_that_is_not_there_is_a_usage_error() {
        let (code, words) = exits(ArcError::NotFound {
            name: "ghost".into(),
        });
        assert_eq!(code, 2);
        assert_eq!(words, "Arc not found: ghost");
    }

    #[test]
    fn a_blocked_join_is_a_refusal() {
        assert_eq!(exits(ArcError::Blocked(Vec::new())).0, 3);
    }

    #[test]
    fn a_conflicted_join_is_a_refusal() {
        assert_eq!(exits(ArcError::Conflicted(vec!["a.rs".into()])).0, 3);
    }

    #[test]
    fn a_refusal_sentence_is_a_refusal() {
        assert_eq!(exits(ArcError::Refused("step 2 is done".into())).0, 3);
    }

    #[test]
    fn git_failing_is_a_failure() {
        let (code, words) = exits(ArcError::Git {
            what: "git add failed".into(),
            args: vec!["add".into()],
            stderr: "fatal: index.lock".into(),
        });
        assert_eq!(code, 1);
        assert_eq!(words, "git add failed: fatal: index.lock");
    }

    #[test]
    fn the_filesystem_failing_is_a_failure() {
        let e = ArcError::Io {
            what: "cannot write x".into(),
            path: "x".into(),
            source: std::io::Error::other("denied"),
        };
        assert_eq!(exits(e).0, 1);
    }

    // ── the step receipt (Spec S03) ────────────────────────────────────────

    fn done_outcome() -> ops::StepOutcome {
        ops::StepOutcome {
            arc: "demo".to_string(),
            plan: "/proj/.tug/arcs/demo/plan.md".to_string(),
            step: 3,
            total: 8,
            status: "done".to_string(),
            commit: Some("ccf2c2a6e".to_string()),
            through: Some(8),
        }
    }

    /// A close that ended work says so, in a sentence a stage can read, and
    /// **above** the directive — the instruction to end the turn stays the last
    /// thing in the output.
    #[test]
    fn a_close_with_ended_jobs_prints_them_above_the_directive() {
        let jobs = ["bbul6rv6k".to_string(), "kq2m9x1az".to_string()];
        let lines = step_receipt_lines(&done_outcome(), StepMove::Done, true, Some(&jobs));
        assert_eq!(
            lines,
            vec![
                "Step 3/8 of /proj/.tug/arcs/demo/plan.md is done (run through 8)".to_string(),
                "Commit: ccf2c2a6e".to_string(),
                "Ended 2 background jobs that were still running: bbul6rv6k, kq2m9x1az".to_string(),
                "Step 3 closed. End your turn now — the arc prompts Steps 4–8.".to_string(),
            ],
        );

        // One job is named singly: "1 background jobs" is a machine's sentence.
        let one = ["bbul6rv6k".to_string()];
        let lines = step_receipt_lines(&done_outcome(), StepMove::Done, true, Some(&one));
        assert_eq!(
            lines[2],
            "Ended 1 background job that was still running: bbul6rv6k",
        );
    }

    /// Nothing open, and nobody who answered, read the same in the receipt:
    /// no line. An empty list is a real answer that there was nothing to say.
    #[test]
    fn a_close_with_no_ended_jobs_prints_no_extra_line() {
        let bare = step_receipt_lines(&done_outcome(), StepMove::Done, true, None);
        let empty = step_receipt_lines(&done_outcome(), StepMove::Done, true, Some(&[]));
        assert_eq!(bare, empty);
        assert!(
            !bare.iter().any(|line| line.starts_with("Ended ")),
            "no jobs, no sentence: {bare:?}",
        );
        assert_eq!(bare.len(), 3, "status, commit, directive: {bare:?}");
    }

    /// Off an arc the receipt stays plain — no directive, and the field the
    /// jobs line would come from is one the server never sends there.
    #[test]
    fn a_close_off_an_arc_gets_no_directive() {
        let lines = step_receipt_lines(&done_outcome(), StepMove::Done, false, None);
        assert_eq!(lines.len(), 2, "status and commit only: {lines:?}");
    }

    /// The JSON branch carries the same fact, and an unanswered close omits
    /// the key rather than printing a `null` a script would have to read
    /// around.
    #[test]
    fn the_json_step_outcome_carries_the_jobs_it_ended() {
        let mut value = serde_json::json!({"step": 3});
        merge_jobs_ended(&mut value, Some(&["bbul6rv6k".to_string()]));
        assert_eq!(value["jobs_ended"], serde_json::json!(["bbul6rv6k"]));

        let mut unanswered = serde_json::json!({"step": 3});
        merge_jobs_ended(&mut unanswered, None);
        assert!(unanswered.get("jobs_ended").is_none());

        let mut quiet = serde_json::json!({"step": 3});
        merge_jobs_ended(&mut quiet, Some(&[]));
        assert_eq!(quiet["jobs_ended"], serde_json::json!([]));
    }

    // ── `arc status` and the wait line ─────────────────────────────────────

    fn bound_status() -> ops::ArcStatus {
        ops::ArcStatus {
            name: "demo".to_string(),
            id: "tugarc/demo#1".to_string(),
            branch: Some("tugarc/demo".to_string()),
            base_branch: Some("main".to_string()),
            stage: "implementing".to_string(),
            rounds: 3,
            worktree: Some("/proj/.tug/worktrees/demo".to_string()),
            worktree_dirty: false,
            draft: false,
            join_journal_phase: None,
            bound_session: Some("seg-1".to_string()),
            arc_stage: Some("implement".to_string()),
            stopped: None,
            step_current: Some(3),
            step_total: Some(8),
            run_position: Some(3),
            run_length: Some(8),
            step_title: Some("A step".to_string()),
            documents: ops::ArcDocuments::default(),
            last_activity: Some("2026-09-26T00:00:00Z".to_string()),
            fit: None,
            audited_at: None,
            audit_staleness: None,
            disagreements: Vec::new(),
        }
    }

    /// The wait line sits immediately after `Last activity:`, because the two
    /// answer one question between them: when the arc last moved, and why it
    /// has not moved since.
    #[test]
    fn a_status_prints_waiting_only_when_an_instance_answers_one() {
        let fact = serde_json::json!({
            "sentence": "1 background job open (bash, 23 min) since a step closed",
            "jobs": [{"key": "t1", "kind": "bash", "open_for_secs": 1380}],
        });
        let lines = status_lines(&bound_status(), Some(&fact));
        let at = lines
            .iter()
            .position(|line| line.starts_with("Waiting: "))
            .expect("the wait line is printed");
        assert_eq!(
            lines[at],
            "Waiting: 1 background job open (bash, 23 min) since a step closed",
        );
        assert!(lines[at - 1].starts_with("Last activity: "));

        // Nobody answered — no instance, or one older than the op. The status
        // is otherwise unchanged, which is what degrading means here.
        let bare = status_lines(&bound_status(), None);
        assert!(!bare.iter().any(|line| line.starts_with("Waiting: ")));
        assert_eq!(bare.len(), lines.len() - 1);
    }

    /// A fact with no sentence on it — a shape only a newer server could send —
    /// prints no line rather than an empty one.
    #[test]
    fn a_wait_fact_with_no_sentence_prints_nothing() {
        let fact = serde_json::json!({"jobs": []});
        let lines = status_lines(&bound_status(), Some(&fact));
        assert!(!lines.iter().any(|line| line.starts_with("Waiting")));
    }

    /// An unbound arc has no wait by construction: nobody can be waiting on a
    /// seat that does not exist, so the verb asks no instance at all.
    #[test]
    fn an_unbound_arc_asks_no_instance() {
        let mut data = bound_status();
        data.bound_session = None;
        let lines = status_lines(&data, None);
        assert!(lines.contains(&"Session: none (unbound)".to_string()));
        assert!(!lines.iter().any(|line| line.starts_with("Waiting")));
    }

    /// An arc with no branch prints what it has — its stage, its stop, its
    /// documents — and says the branch is not made yet, in place of a base, a
    /// round count and a worktree it does not have.
    #[test]
    fn a_branchless_arc_prints_its_record_and_documents_and_no_tree() {
        let mut data = bound_status();
        data.stage = "paperwork".to_string();
        data.branch = None;
        data.base_branch = None;
        data.worktree = None;
        data.rounds = 0;
        data.arc_stage = Some("devise".to_string());
        data.stopped = Some(ops::ArcStatusStop {
            stage: "devise".to_string(),
            reason: "needs a decision".to_string(),
        });
        data.documents.brief = Some("/proj/.tug/arcs/demo/brief.md".to_string());

        let lines = status_lines(&data, None);
        assert!(lines.contains(&"Stage: paperwork".to_string()));
        assert!(lines.contains(&"Arc stage: devise".to_string()));
        assert!(lines.contains(&"Stopped: in devise — needs a decision".to_string()));
        assert!(
            lines.contains(
                &"Branch: none yet (made when the implement stage is seated)".to_string()
            )
        );
        assert!(lines.contains(&"Brief: /proj/.tug/arcs/demo/brief.md".to_string()));
        assert!(
            !lines.iter().any(|line| line.starts_with("Base: ")
                || line.starts_with("Rounds: ")
                || line.starts_with("Worktree: ")),
            "{lines:#?}"
        );
        assert!(lines.contains(&"Session: seg-1".to_string()));
    }

    /// All five outcomes, so the one that means "work is required" cannot be
    /// widened by accident: a deferral that exited 1 was the command
    /// contradicting its own `status: ok` JSON.
    #[test]
    fn only_a_conflicted_replay_exits_non_zero() {
        assert_eq!(
            replay_exit_status(&ReplayOutcome::Replayed {
                base_head: "abc".into(),
                mapping: Vec::new(),
                brought_in: Vec::new(),
                recalled: Vec::new(),
            }),
            0
        );
        assert_eq!(
            replay_exit_status(&ReplayOutcome::Recorded {
                base_head: "abc".into(),
                remapped: Vec::new(),
                unmapped: Vec::new(),
            }),
            0
        );
        assert_eq!(replay_exit_status(&ReplayOutcome::Current), 0);
        assert_eq!(
            replay_exit_status(&ReplayOutcome::Deferred {
                reason: "worktree-dirty".into(),
                detail: "the arc worktree has uncommitted changes".into(),
            }),
            0,
            "a deferral is the command declining to act, not a failure"
        );
        assert_eq!(
            replay_exit_status(&ReplayOutcome::Conflicted {
                base_head: "abc".into(),
                round: "def".into(),
                round_subject: "a round".into(),
                paths: vec!["src/a.rs".into()],
            }),
            1,
            "a conflict stops mid-application and demands a person"
        );
        assert_eq!(
            replay_exit_status(&ReplayOutcome::Stopped {
                base_head: "abc".into(),
                round: "def".into(),
                round_subject: "a round".into(),
                paths: vec!["src/a.rs".into()],
                recalled: Vec::new(),
            }),
            1,
            "a stopped replay is waiting on a person"
        );
    }

    #[test]
    fn step_start_refuses_without_through() {
        let err = run_step(
            &Paths::from_env(),
            "any-arc",
            StepAction::Start {
                step: 1,
                through: None,
            },
            false,
            true,
        )
        .unwrap_err();
        assert!(
            err.message().contains("--through"),
            "the refusal must name the flag: {}",
            err.message()
        );
    }

    /// `withdraw` takes no `--through` — it inherits the run's declared
    /// selection the way `done` does — so no argument check stands between the
    /// arm and the op, which is the symmetric fact to the `start` refusal
    /// above. The claim the arm makes beside the call is env-gated on a
    /// calling session and best-effort by construction, so a headless run like
    /// this one takes its early return.
    #[test]
    fn step_withdraw_needs_no_through() {
        let err = run_step(
            &Paths::from_env(),
            "any-arc",
            StepAction::Withdraw { step: 1 },
            false,
            true,
        )
        .unwrap_err();
        assert!(
            !err.message().contains("--through"),
            "a withdrawal inherits the run's selection rather than declaring one: {}",
            err.message()
        );
    }

    // --- the arc record (Spec S06, Spec S07) -------------------------------

    /// A scratch data dir plus the repo root whose arc log it holds. Both
    /// live as long as the fixture; the data dir is redirected off the user's
    /// real one, which is why every arc test here is `#[serial]`.
    struct ArcFixture {
        _home: tempfile::TempDir,
        repo: tempfile::TempDir,
    }

    impl ArcFixture {
        fn root(&self) -> &std::path::Path {
            self.repo.path()
        }

        /// The arc log's lines, so a test can count what was written rather
        /// than infer it from what was read back.
        fn log_lines(&self) -> Vec<String> {
            let path = tugtool_core::paths::project_state_dir(self.root())
                .join(tugtool_core::paths::ARC_LOG);
            std::fs::read_to_string(path)
                .unwrap_or_default()
                .lines()
                .map(str::to_owned)
                .collect()
        }

        /// Write a brief into the arc's own documents home.
        fn write_brief(&self, arc: &str) {
            self.write_document(arc, "brief.md");
        }

        fn write_document(&self, arc: &str, file: &str) {
            let dir = self.root().join(".tug").join("arcs").join(arc);
            std::fs::create_dir_all(&dir).expect("documents dir");
            std::fs::write(dir.join(file), "# Fixture\n").expect("write document");
        }

        fn write_log(&self, lines: &str) {
            let state = tugtool_core::paths::project_state_dir(self.root());
            std::fs::create_dir_all(&state).expect("state dir");
            std::fs::write(state.join(tugtool_core::paths::ARC_LOG), lines).expect("write log");
        }
    }

    fn arc_fixture() -> ArcFixture {
        let home = tempfile::tempdir().expect("tempdir");
        // SAFETY: these tests are #[serial]; no other thread reads the
        // environment concurrently while this runs.
        unsafe {
            std::env::set_var("TUG_DATA_DIR", home.path());
        }
        ArcFixture {
            _home: home,
            repo: tempfile::tempdir().expect("tempdir"),
        }
    }

    #[test]
    #[serial_test::serial]
    fn opening_an_arc_writes_one_start_line() {
        let fixture = arc_fixture();
        fixture.write_brief("demo");
        let opened =
            tugarc_core::ops::open_arc(&Paths::from_env(), fixture.root(), "demo").expect("opened");
        assert!(opened.started);
        assert!(!opened.resumed);
        assert_eq!(
            opened.record.document.as_deref(),
            Some(".tug/arcs/demo/brief.md")
        );
        let starts = fixture
            .log_lines()
            .iter()
            .filter(|line| line.contains("arc-start"))
            .count();
        assert_eq!(starts, 1);
    }

    #[test]
    #[serial_test::serial]
    fn opening_the_same_arc_twice_is_one_arc() {
        let fixture = arc_fixture();
        fixture.write_brief("demo");
        tugarc_core::ops::open_arc(&Paths::from_env(), fixture.root(), "demo").expect("opened");
        let reopened = tugarc_core::ops::open_arc(&Paths::from_env(), fixture.root(), "demo")
            .expect("reopened");
        assert!(
            !reopened.started,
            "a second run on the same arc opens nothing"
        );
        let starts = fixture
            .log_lines()
            .iter()
            .filter(|line| line.contains("arc-start"))
            .count();
        assert_eq!(starts, 1);
    }

    #[test]
    #[serial_test::serial]
    fn a_arc_with_no_documents_says_to_write_one() {
        let fixture = arc_fixture();
        let err = tugarc_core::ops::open_arc(&Paths::from_env(), fixture.root(), "empty")
            .unwrap_err()
            .to_string();
        assert!(
            err.contains("has no brief, plan, or task list") && err.contains(".tug/arcs/empty"),
            "the refusal must name the address to write to: {err}"
        );
    }

    #[test]
    #[serial_test::serial]
    fn resuming_a_stopped_arc_writes_the_resume_and_clears_the_stop() {
        let fixture = arc_fixture();
        fixture.write_log(&format!(
            "{}{}",
            "2026-08-24T10:00:00Z  demo  arc-start  arc/idea.md\n",
            "2026-08-24T10:05:00Z  demo  arc-stop  review lint failed\n"
        ));
        let before = fixture.log_lines().len();
        let opened = tugarc_core::ops::open_arc(&Paths::from_env(), fixture.root(), "demo")
            .expect("resumed");
        assert!(!opened.started);
        assert!(opened.resumed);
        assert_eq!(opened.record.stopped, None, "the stop is cleared");
        assert_eq!(
            opened.record.resume,
            Some(tugarc_core::ArcStage::Review),
            "and the stage it stopped in is the one to rotate again"
        );
        assert_eq!(
            fixture.log_lines().len(),
            before + 1,
            "one `arc-resume` line"
        );

        // An arc that is not stopped has nothing to resume, and a second run
        // on it writes nothing.
        let after = fixture.log_lines().len();
        let again = tugarc_core::ops::open_arc(&Paths::from_env(), fixture.root(), "demo")
            .expect("still open");
        assert!(!again.resumed);
        assert_eq!(fixture.log_lines().len(), after);
    }

    #[test]
    #[serial_test::serial]
    fn an_unknown_arc_has_no_arc() {
        let fixture = arc_fixture();
        assert!(tugarc_core::read_arc(&Paths::from_env(), fixture.root(), "nonexistent").is_none());
    }

    #[test]
    #[serial_test::serial]
    fn a_synthesized_log_round_trips_into_the_reported_payload() {
        let fixture = arc_fixture();
        fixture.write_log(
            "2026-08-24T10:00:00Z  demo  arc-start  arc/idea.md\n\
             2026-08-24T10:01:00Z  demo  arc-plan  arc/d.md\n\
             2026-08-24T10:02:00Z  demo  arc-stage  devise sess-1 opus\n\
             2026-08-24T11:00:00Z  demo  arc-stage  review sess-2 -\n",
        );
        let payload = ArcReportPayload {
            name: "demo".to_string(),
            arc: tugarc_core::read_arc(&Paths::from_env(), fixture.root(), "demo"),
        };
        let value = serde_json::to_value(&payload).expect("serialize");
        assert_eq!(value["name"], "demo");
        assert_eq!(value["arc"]["document"], "arc/idea.md");
        assert_eq!(value["arc"]["plan"], "arc/d.md");
        assert_eq!(value["arc"]["stages"][0]["stage"], "devise");
        assert_eq!(value["arc"]["stages"][0]["model"], "opus");
        assert_eq!(value["arc"]["stages"][1]["stage"], "review");
        assert!(value["arc"]["stages"][1]["model"].is_null());
        assert_eq!(value["arc"]["done"], false);
    }

    #[test]
    fn the_config_payload_reports_every_stage_key_as_null_when_undeclared() {
        // A project that declares none must still report all four, so a
        // consumer reads the same shape whatever the project says.
        let payload = ConfigPayload::of(tugtool_core::config::TugConfig::default());
        let value = serde_json::to_value(&payload).expect("serialize");
        for key in [
            "devise_model",
            "review_model",
            "implement_model",
            "implement_compact_tokens",
            "idle_settle_secs",
        ] {
            assert!(
                value.get(key).is_some_and(serde_json::Value::is_null),
                "{key} must be reported as null, not absent"
            );
        }
        // Codex's stages are a table of their own, in the same shape.
        assert_eq!(
            value["codex"],
            serde_json::json!({
                "devise_model": null,
                "review_model": null,
                "implement_model": null,
                "audit_model": null,
            })
        );
    }

    #[test]
    fn a_retired_spikes_table_loads_and_is_named_as_ignored() {
        let config: tugtool_core::config::Config =
            toml::from_str("[tugtool.spikes]\nfiles = \"spikes/*/spike.toml\"\n").expect("parse");
        config
            .tugtool
            .validate()
            .expect("the project goes on working");
        let value = serde_json::to_value(ConfigPayload::of(config.tugtool)).expect("serialize");
        let ignored = value["ignored"][0].as_str().expect("one line");
        assert!(
            ignored.starts_with("[tugtool.spikes] is retired"),
            "{ignored}"
        );
    }

    #[test]
    fn the_config_payload_reports_doctrine_and_laws() {
        // Undeclared, both are empty lists rather than absent, so a stage
        // reads one shape whether or not the project wrote a supplement.
        let silent =
            serde_json::to_value(ConfigPayload::of(tugtool_core::config::TugConfig::default()))
                .expect("serialize");
        assert_eq!(silent["doctrine"], serde_json::json!([]));
        assert_eq!(silent["laws"], serde_json::json!([]));

        let config: tugtool_core::config::Config = toml::from_str(
            "[tugtool.arc]\ndoctrine = [\"doc/arc.md\"]\nlaws = [\"doc/laws.md\", \"doc/decisions.md\"]\n",
        )
        .expect("parse");
        let declared = serde_json::to_value(ConfigPayload::of(config.tugtool)).expect("serialize");
        assert_eq!(declared["doctrine"], serde_json::json!(["doc/arc.md"]));
        assert_eq!(
            declared["laws"],
            serde_json::json!(["doc/laws.md", "doc/decisions.md"])
        );
    }

    #[test]
    #[serial_test::serial]
    fn an_arc_stopped_by_a_closing_card_resumes_from_a_fresh_one() {
        // The accidental resume, made the designed one: a card that closed
        // mid-stage leaves `arc-stop … card closed`, and the ordinary resume
        // path picks the arc back up from wherever the user asks next.
        let home = tempfile::tempdir().unwrap();
        // SAFETY: `#[serial]`; no other thread reads the environment here.
        unsafe {
            std::env::set_var("TUG_DATA_DIR", home.path());
        }
        let repo = tempfile::tempdir().unwrap();
        let root = repo.path();
        tugarc_core::append_arc_start(&Paths::from_env(), root, "demo", "arc/demo-brief.md")
            .unwrap();
        tugarc_core::append_arc_stage(
            &Paths::from_env(),
            root,
            "demo",
            tugarc_core::ArcStage::Review,
            "claude-1",
            None,
        )
        .unwrap();
        tugarc_core::arc::append_arc_stop(
            &Paths::from_env(),
            root,
            "demo",
            tugarc_core::ArcStage::Review,
            tugarc_core::arc::ArcStopReason::CardClosed,
        )
        .unwrap();

        let opened = tugarc_core::ops::open_arc(&Paths::from_env(), root, "demo").expect("resume");
        assert!(!opened.started, "the arc is the same one, not a second");
        assert!(
            opened.resumed,
            "and it resumes rather than reporting nothing to do"
        );
        assert_eq!(opened.record.stopped, None, "the resume clears the stop");
        assert_eq!(
            opened.record.resume,
            Some(tugarc_core::ArcStage::Review),
            "and names the stage to rotate again",
        );
    }

    #[test]
    fn an_endings_broadcast_names_the_gesture_that_ended_the_arc() {
        let discard = arc_gone_body(
            std::path::Path::new("/p"),
            "tugarc/demo#1",
            ArcGone::Discarded,
        );
        assert_eq!(discard["op"], "arc_gone");
        assert_eq!(discard["reason"], "discarded");
        assert_eq!(discard["arc_id"], "tugarc/demo#1");

        let join = arc_gone_body(std::path::Path::new("/p"), "tugarc/demo#1", ArcGone::Joined);
        assert_eq!(join["reason"], "joined");
    }

    #[test]
    #[serial_test::serial]
    fn no_arc_serializes_as_null_rather_than_an_absent_key() {
        let payload = ArcReportPayload {
            name: "demo".to_string(),
            arc: None,
        };
        let value = serde_json::to_value(&payload).expect("serialize");
        assert!(value["arc"].is_null());
    }
}
