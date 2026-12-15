//! The run's quiet lines — **a derived view of the arc log**, painted on the
//! card bound to the arc (W8 Task 3).
//!
//! The user watches a run from the card, and before this the only sign of one
//! moving was a stuck indicator. Every manipulation of an arc's step list now
//! draws one line there: an arc created, a run declared, a step started,
//! closed, withdrawn, parked or reopened, a `mark`, and each round.
//!
//! # Why the observer and not the verb
//!
//! The first cut had each `tugtool arc` verb post its own announcement. That
//! is the wrong binding twice over, and the second reason is the load-bearing
//! one:
//!
//! - **A post is a second fallible write** — the exact shape W2 spent a
//!   workstream closing. A verb whose row moved and whose announcement did not
//!   is a gesture that happened and was never seen, and nothing anywhere would
//!   know. Part II's second sentence: *verbs succeed while achieving nothing.*
//! - **A post is an act a caller performs, so a caller can omit it.** Every
//!   new call site, every second implementation, every hand-run verb is another
//!   chance for the announcement to be forgotten — and a forgotten announcement
//!   is precisely this incident's shape.
//!
//! Deriving it from the record inverts both. The arc log is *already* what
//! every surface reads an arc's state from, so the announcement is skippable
//! only by not writing the record — at which point the mutation did not happen.
//! A verb run by hand in a bare terminal announces on the card identically,
//! because nothing about the caller is an input. There is one writer of the
//! fact and one reader of it.
//!
//! # How it observes
//!
//! **By watching, never by polling.** The arc log lives under the data dir
//! rather than under a workspace root, so no watcher this process already runs
//! reaches it — `changeset_all`'s docblock says exactly that, and stats the
//! file on a timer because a *bump* is all it needs. A line on the card is not
//! a bump: it is the thing the user is watching for, and a second of latency
//! bought by burning a syscall a second on every open project is a bad trade
//! twice over.
//!
//! So this arms its own `notify` watch on the projects directory, recursively,
//! and the kernel says when a log grew. A watch that cannot be armed logs at
//! `error` and the observer stops; there is deliberately **no poll fallback**,
//! because a fallback is how a poll becomes permanent.
//!
//! # Which lines are news
//!
//! Two filters, and each closes a hole the other leaves open.
//!
//! A **byte cursor** per log, starting at zero, is what makes a line paint
//! *once*: every wake reads only what was appended since the last one, and a
//! line caught mid-write waits for its newline rather than arriving in halves.
//!
//! A **timestamp floor** at the observer's own start is what keeps the first
//! wake from painting a project's entire history. The arc log's own first
//! field is a fixed-width UTC timestamp, so the comparison is a string compare
//! against the moment this process began. That is also the whole of the
//! restart story, and it falls out of a fact rather than a trick: a line
//! written before this process started is not news, so a restart paints
//! nothing retroactively and a project opened an hour later is on exactly the
//! same footing as one open at boot.
//!
//! # What it paints on
//!
//! `AgentSupervisor::record_arc_note`, which is the same server-authored
//! channel the arc's own stop receipt uses: a durable `shell_exchanges` row
//! keyed to the card's **line** (so a rotation carries it) plus one unsolicited
//! `arc_note` CONTROL frame so the card paints its live copy now rather than
//! at the next restore ([D111], [P12]).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use notify::Watcher;
use tokio_util::sync::CancellationToken;
use tracing::{debug, error, info, warn};

use super::agent_supervisor::AgentSupervisor;
use super::workspace_registry::WorkspaceRegistry;
use crate::session_ledger::SessionLedger;

/// The record every project keeps, and the one file name this watches for.
const ARC_LOG: &str = tugtool_core::paths::ARC_LOG;

/// The directory every project's arc log lives under, created if absent so
/// the watch has something to attach to before the first arc exists.
fn logs_root() -> PathBuf {
    let root = tugcore::instance::base_data_dir().join("projects");
    let _ = std::fs::create_dir_all(&root);
    root
}

/// What the observer needs to run.
pub struct ArcNotesContext {
    pub registry: Arc<WorkspaceRegistry>,
    pub supervisor: Arc<AgentSupervisor>,
    pub sessions: Arc<SessionLedger>,
    pub cancel: CancellationToken,
    /// The auto-resume scheduler, told once per wake that an arc log grew,
    /// so an arc row whose arc was picked up or ended is read again. Its own
    /// watch would be a second one on the same files.
    pub auto_resume_tx:
        Option<tokio::sync::mpsc::UnboundedSender<crate::auto_resume::AutoResumeEvent>>,
}

/// Watch every project's arc log and paint each announceable line.
pub async fn run_arc_notes(ctx: ArcNotesContext) {
    let root = logs_root();
    let (wake_tx, mut wake_rx) = tokio::sync::mpsc::channel::<()>(1);
    // The callback runs on notify's own thread and must not block. `try_send`
    // on a depth-1 channel is exactly the coalescing this wants: a burst of
    // FSEvents leaves one pending wake, and a wake already pending is a wake
    // this event is covered by.
    let watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        let Ok(event) = event else { return };
        if event
            .paths
            .iter()
            .any(|path| path.file_name().is_some_and(|name| name == ARC_LOG))
        {
            let _ = wake_tx.try_send(());
        }
    });
    let mut watcher = match watcher {
        Ok(watcher) => watcher,
        Err(err) => {
            error!(error = %err, "the arc-note observer could not create a watcher — the card will show no run progress");
            return;
        }
    };
    if let Err(err) = watcher.watch(&root, notify::RecursiveMode::Recursive) {
        error!(dir = %root.display(), error = %err, "the arc-note observer could not watch the project state dirs — the card will show no run progress");
        return;
    }
    info!(dir = %root.display(), "arc-note observer watching");

    // `watcher` is held for the whole loop deliberately: dropping it
    // unregisters the OS watch, and a watcher bound only long enough to call
    // `watch` is the classic way to end up with no events and no error.
    //
    // Every line already on disk belongs to a run this process did not watch.
    let floor = tugtool_core::session::now_iso8601();
    let mut cursors: HashMap<PathBuf, u64> = HashMap::new();

    loop {
        tokio::select! {
            _ = ctx.cancel.cancelled() => {
                debug!("arc-note observer shutting down");
                return;
            }
            received = wake_rx.recv() => {
                if received.is_none() {
                    return;
                }
            }
        }
        sweep(&ctx, &floor, &mut cursors).await;
        if let Some(tx) = ctx.auto_resume_tx.as_ref() {
            let _ = tx.send(crate::auto_resume::AutoResumeEvent::ArcLogChanged);
        }
    }
}

/// Read what every open project's log has grown by, and paint it.
///
/// The registry is enumerated per wake rather than watched, because a wake
/// already means a log moved and the set of open projects is a handful of
/// entries behind a mutex. A project the registry does not hold has no card to
/// paint on, so its log is not read at all.
async fn sweep(ctx: &ArcNotesContext, floor: &str, cursors: &mut HashMap<PathBuf, u64>) {
    for (root, _key) in ctx.registry.project_dirs() {
        // Resolved rather than joined, so a project whose state dir still
        // holds the legacy name is folded forward before the cursor is taken
        // against it ([P04]).
        let path = tugtool_core::paths::arc_log_path(&root);
        let fresh = match read_fresh_lines(&path, cursors) {
            Ok(lines) => lines,
            Err(err) => {
                // A log that cannot be read is a log with nothing to say. The
                // cursor is left where it was, so a transient error costs a
                // wake rather than a run's worth of lines.
                debug!(path = %path.display(), error = %err, "arc log unreadable");
                continue;
            }
        };
        for line in fresh {
            if !is_news(&line, floor) {
                continue;
            }
            announce_line(ctx, &root, &line).await;
            probe_on_round(ctx, &root, &line).await;
        }
    }
}

/// Probe the arc a round line names against its live siblings.
///
/// A round is the moment an arc's paths change, so it is the moment a
/// crossing can appear — and the record is the trigger for the same reasons it
/// is the card's: a hand-run `arc commit` probes exactly as a stage's does.
/// The probe records what it finds in the arc log itself; those lines are not
/// rounds, so they wake this observer and probe nothing.
///
/// A crossing conflict is settled on a task of its own, so a settle that
/// spends minutes in a model never holds the next line back.
async fn probe_on_round(ctx: &ArcNotesContext, root: &Path, line: &str) {
    let Some((_timestamp, arc, marker, note)) = tugarc_core::log::split_log_line(line) else {
        return;
    };
    // An arc that ends leaves its base's join line, and the arc behind it is
    // the head now. A join moves the base and wakes the engine on its own; a
    // discard moves nothing, and without this the next arc in line waited
    // for some unrelated wake to learn it was first.
    if tugarc_core::log::is_terminal(marker, note) {
        super::base_motion::wake_on_round();
        return;
    }
    if !is_round(marker, note) {
        return;
    }
    // A round moves the arc's head, which is what takes a finished arc's
    // audit stale and seats its re-audit. A round a stage makes is followed
    // by its turn's end, which wakes the engine anyway; a hand-run `arc
    // commit` has no turn, and without this its arc sat stale until some
    // unrelated wake.
    super::base_motion::wake_on_round();
    let repo = root.to_path_buf();
    let arc = arc.to_string();
    let probed = arc.clone();
    let result = tokio::task::spawn_blocking(move || {
        let found = tugarc_core::crossing::probe_crossings(
            &tugcore::instance::Paths::from_env(),
            &repo,
            &arc,
        )?;
        // A path that first crosses is news to both arcs' sessions; the
        // notices are composed here, beside the git they read.
        let notices: Vec<_> = found
            .iter()
            .filter_map(|crossing| {
                tugarc_core::crossing::crossing_notices(&repo, &arc, crossing).ok()
            })
            .flatten()
            .collect();
        // Which conflicts no settle has finished over, read here too: it is
        // a git read, and this is the blocking side.
        let due: Vec<bool> = found
            .iter()
            .map(|c| tugarc_core::crossing::needs_settle(&repo, &arc, c))
            .collect();
        Ok::<_, tugarc_core::ArcError>((found, notices, due))
    })
    .await;
    match result {
        Ok(Ok((found, notices, due))) => {
            debug!(arc = %probed, crossings = found.len(), "crossing probe");
            for notice in notices {
                super::base_motion::queue_crossing_notice(root, &notice.arc, &notice.text);
            }
            // Every sibling this arc conflicts with now, and which of those
            // conflicts no settle has finished over — the gate for both the
            // pairwise settles and the composed one below.
            let conflicting: Vec<String> = found
                .iter()
                .filter(|c| !c.conflicts.is_empty())
                .map(|c| c.sibling.clone())
                .collect();
            // A settle is spent only on a conflict no settle has finished over:
            // one that stands unchanged was settled when it first appeared, and
            // re-running the ladder — and opening a scratch worktree — on every
            // later round of either arc is work the cache has already done. A
            // settle that failed or was lost to a restart never marked its
            // conflict, so the next round runs it again.
            let due: Vec<_> = found
                .into_iter()
                .zip(due)
                .filter_map(|(c, due)| due.then_some(c))
                .collect();
            let any_due = !due.is_empty();
            for crossing in due {
                super::crossing_settle::settle_in_background(
                    super::crossing_settle::SettleContext::from_supervisor(&ctx.supervisor),
                    root.to_path_buf(),
                    probed.clone(),
                    crossing.sibling,
                );
            }
            // When this arc conflicts with two or more siblings, each pair of
            // them is composed against this arc, so the three-way conflict its
            // later join meets once the siblings land is taught now rather than
            // met fresh ([F03d]). The compose no-ops when a sibling pair does
            // not itself conflict.
            if any_due {
                for i in 0..conflicting.len() {
                    for j in (i + 1)..conflicting.len() {
                        super::crossing_settle::compose_in_background(
                            super::crossing_settle::SettleContext::from_supervisor(&ctx.supervisor),
                            root.to_path_buf(),
                            probed.clone(),
                            conflicting[i].clone(),
                            conflicting[j].clone(),
                        );
                    }
                }
            }
        }
        Ok(Err(err)) => warn!(arc = %probed, error = %err, "crossing probe failed"),
        Err(err) => warn!(arc = %probed, error = %err, "crossing probe task failed"),
    }
}

/// Whether a line records a round: its marker is the round's short sha, and
/// it is not a teardown, whose marker is a sha too.
fn is_round(marker: &str, note: &str) -> bool {
    !tugarc_core::log::is_terminal(marker, note) && is_short_sha(marker)
}

/// Whether an arc log line was written after this observer started.
///
/// The log's first field is a fixed-width UTC timestamp, so "after" is a
/// string compare. A line whose shape this cannot read is **not** news: an
/// unparseable line is one nothing else in the machine reads either, and
/// painting it would be guessing.
fn is_news(line: &str, floor: &str) -> bool {
    tugarc_core::log::split_log_line(line).is_some_and(|(timestamp, _, _, _)| timestamp >= floor)
}

/// The complete lines appended to `path` since this process last looked.
///
/// The cursor advances only past bytes that ended in a newline, so a line
/// caught mid-write is read whole on the next wake rather than split in two.
/// A file that shrank was replaced rather than appended to — the cursor is
/// reset to its end, because there is no telling which bytes moved.
///
/// A log seen for the first time reads from **zero**, and what keeps that from
/// painting a whole history is the timestamp floor rather than a seeded
/// cursor: a seed would swallow the first line of any project that opened
/// after this process did.
fn read_fresh_lines(
    path: &Path,
    cursors: &mut HashMap<PathBuf, u64>,
) -> std::io::Result<Vec<String>> {
    use std::io::{Read, Seek, SeekFrom};

    let length = match std::fs::metadata(path) {
        Ok(meta) => meta.len(),
        // No log yet. The first append creates it, and creating it is itself
        // an event this observer is watching for.
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(err) => return Err(err),
    };
    let cursor = cursors.get(path).copied().unwrap_or(0);
    if length < cursor {
        cursors.insert(path.to_path_buf(), length);
        return Ok(Vec::new());
    }
    if length == cursor {
        return Ok(Vec::new());
    }
    let mut file = std::fs::File::open(path)?;
    file.seek(SeekFrom::Start(cursor))?;
    let mut tail = String::new();
    file.take(length - cursor).read_to_string(&mut tail)?;
    let complete = match tail.rfind('\n') {
        Some(last) => &tail[..=last],
        // Bytes with no newline in them are half a line. Leave the cursor.
        None => return Ok(Vec::new()),
    };
    cursors.insert(path.to_path_buf(), cursor + complete.len() as u64);
    Ok(complete
        .lines()
        .filter(|line| !line.trim().is_empty())
        .map(str::to_owned)
        .collect())
}

/// Paint one arc log line on every live card bound to the arc it names.
async fn announce_line(ctx: &ArcNotesContext, root: &Path, line: &str) {
    let Some((_timestamp, arc, marker, note)) = tugarc_core::log::split_log_line(line) else {
        return;
    };
    let Some(sentence) = note_for_line(arc, marker, note) else {
        return;
    };
    let command = command_for_line(arc, marker);
    let mut painted: std::collections::HashSet<String> = std::collections::HashSet::new();
    let bound = match ctx.sessions.live_sessions_on_arc_named(arc) {
        Ok(bound) => bound,
        Err(err) => {
            warn!(arc, error = %err, "could not resolve the cards an arc log line belongs to");
            return;
        }
    };
    for (session, project_dir) in bound {
        if !session_works_in(&project_dir, root) {
            continue;
        }
        // **One line per card, not per bound row.** A rotation leaves the
        // retired segment's row `live` on the same line until the card closes,
        // and `seat_line_binding` is what keeps only one of them bound — a
        // belt to that brace, because two rows resolving to one card would
        // draw the gesture twice on it.
        //
        // Resolved *before* painting, not after: a check that runs after the
        // row is written is not a guard, it is a count.
        let card = match ctx.supervisor.card_entry_for_segment(&session).await {
            Some((card, _)) => card.as_str().to_string(),
            None => session.clone(),
        };
        if !painted.insert(card) {
            continue;
        }
        ctx.supervisor
            .record_arc_note(&session, &project_dir, &command, &sentence)
            .await;
        // **The record is the gate's backstop.** The close's own report to the
        // server (`POST /api/session {op:"step_closed"}`) is the timely path
        // and this is the one that cannot be skipped: a report that never
        // landed still reaches the boundary here, one watch event late. Late
        // is the right failure — the gate would otherwise be open for the
        // whole turn.
        if let Some(step) = closed_step(marker, note) {
            ctx.supervisor
                .mark_step_closed_this_turn(&session, step)
                .await;
            // And the boundary ends the step's jobs, on the same backstop
            // footing: the timely path is the close's own `step_closed` post,
            // and this is the one that cannot be skipped.
            //
            // **Under the same gate the server arm applies**, and not under
            // this loop's membership. Membership here is *bound*, which is
            // wider than *running*: a card bound to an arc whose record is
            // stopped or done would otherwise have its background work killed
            // by a hand-run `arc step done` — and silently, because the
            // receipt that names what was ended comes from the server's
            // answer, which declined on that reading ([P01]).
            if crate::wheel::arc_is_running(&ctx.sessions, &session) {
                ctx.supervisor.end_step_jobs(&session).await;
            }
        }
    }
}

/// Whether a session working `project_dir` belongs to the checkout `root`,
/// whose arc log this line came from.
///
/// An arc's *name* does not place it — two checkouts may each have a
/// `refactor` — so the record's own tree is what decides which cards hear
/// about it. Containment rather than equality, because an arc's stage session
/// works the **worktree** (`<root>/.tug/worktrees/<arc>`) and never the root.
///
/// **Both sides pass through [`canonical_repo_root`] first**, because the two
/// spellings arrive from different writers: `root` is the registry's original
/// pre-canonicalized project path (`/w/tug`, say — the spelling the
/// workspace was opened by), while `project_dir` is what the binding row
/// recorded (`/Users/…/work/tug`). A raw `starts_with` across those
/// filtered every line of the wheel machinery's first fully-instrumented run
/// — silently, because a non-member is not an error — and with it the gate's
/// record-side backstop. One repo, one spelling, is the state dir's own rule
/// ([`project_state_dir`]); the membership test follows it.
pub(crate) fn session_works_in(project_dir: &str, root: &Path) -> bool {
    let session = tugtool_core::paths::canonical_repo_root(Path::new(project_dir));
    let root = tugtool_core::paths::canonical_repo_root(root);
    session.starts_with(&root)
}

/// The step a line closed, when it closed one.
fn closed_step(marker: &str, note: &str) -> Option<u32> {
    matches!(marker, "step-done" | "step-withdrawn")
        .then(|| tugarc_core::log::read_step_fields(note).map(|(current, _)| current))
        .flatten()
}

/// The sentence one arc log line paints, or `None` for a line the card has
/// nothing to say about.
///
/// **The closed set is the nine gestures W8 names**, and the omissions are
/// deliberate rather than pending: a join or a discard already paints its own
/// landing receipt, an `arc-*` marker is the arc's own record and ends in
/// the arc receipt, and `replayed` / `verified` are their own verbs with their
/// own read-outs. A tenth line about the same event is noise, not visibility.
///
/// Two `arc-*` markers are the exception, because no other surface says them:
/// `arc-answer` and `arc-left-stopped` are the user's own replies to an ask,
/// and the row they paint is what answers the stop receipt's question on the
/// card — the later row for the arc that folds it away.
pub fn note_for_line(arc: &str, marker: &str, note: &str) -> Option<String> {
    // A teardown is not a step gesture, and its marker is a sha — so this test
    // comes first, or a join would read as a round.
    if tugarc_core::log::is_terminal(marker, note) {
        return None;
    }
    match marker {
        "created" => Some(format!("{arc}: arc created")),
        "run-through" => {
            let through = note.trim();
            (!through.is_empty()).then(|| format!("{arc}: run declared through step {through}"))
        }
        "step-start" | "step-done" | "step-withdrawn" | "step-reset" | "step-reopen" => {
            let (current, total) = tugarc_core::log::read_step_fields(note)?;
            let tail = tugarc_core::log::read_step_title(note, current);
            let tail = tail.as_deref();
            Some(match marker {
                // A start's tail is the step's title, which is the one thing
                // the card cannot get from anywhere else while the step runs.
                "step-start" => with_tail(format!("{arc}: step {current}/{total} started"), tail),
                // A done's tail is the round's sha.
                "step-done" => match tail {
                    Some(sha) => format!("{arc}: step {current}/{total} closed ({sha})"),
                    None => format!("{arc}: step {current}/{total} closed"),
                },
                "step-withdrawn" => format!("{arc}: step {current}/{total} withdrawn"),
                "step-reset" => format!("{arc}: step {current}/{total} parked back to pending"),
                _ => with_tail(format!("{arc}: step {current}/{total} reopened"), tail),
            })
        }
        "built" | "audited" => Some(format!("{arc}: marked {marker}")),
        "arc-answer" => {
            let answer = note.trim();
            (!answer.is_empty()).then(|| format!("{arc}: you answered · {answer}"))
        }
        "arc-left-stopped" => Some(format!("{arc}: left stopped")),
        // A round: the marker *is* the short sha and the note is the verbatim
        // instruction. `-` is `arc commit` finding nothing to commit, which
        // moved no record and says nothing.
        sha if is_short_sha(sha) => Some(with_tail(
            format!("{arc}: round {sha}"),
            Some(note).filter(|n| !n.is_empty()),
        )),
        _ => None,
    }
}

/// The `$` command a row shows, **rendered from the record** rather than
/// echoed from an invocation.
///
/// The record does not keep how a verb was spelled — which flags it carried,
/// whether the sha was passed or derived — so this is a faithful rendering of
/// what happened and not a transcript of what was typed. It is verb-shaped
/// because that is what a reader recognizes; the sentence beside it carries
/// the truth.
///
/// The head is `arc`, which is what the verb is called. Rows written before
/// the word moved carry `arc …` and are already in the shell ledger, so the
/// deck's matcher claims both heads ([F19]).
fn command_for_line(arc: &str, marker: &str) -> String {
    match marker {
        "created" => format!("arc create {arc}"),
        "run-through" => format!("arc step {arc} start --through"),
        "step-start" => format!("arc step {arc} start"),
        "step-done" => format!("arc step {arc} done"),
        "step-withdrawn" => format!("arc step {arc} withdraw"),
        "step-reset" => format!("arc step {arc} reset"),
        "step-reopen" => format!("arc step {arc} reopen"),
        "built" | "audited" => format!("arc mark {arc} {marker}"),
        "arc-answer" => format!("arc answer {arc}"),
        "arc-left-stopped" => format!("arc keep-stopped {arc}"),
        _ => format!("arc commit {arc}"),
    }
}

/// Whether a marker is a round's short sha — hex, and long enough that no
/// word in the marker vocabulary can be mistaken for one.
fn is_short_sha(marker: &str) -> bool {
    marker.len() >= 7 && marker.len() <= 40 && marker.chars().all(|c| c.is_ascii_hexdigit())
}

fn with_tail(head: String, tail: Option<&str>) -> String {
    match tail {
        Some(tail) => format!("{head} — {tail}"),
        None => head,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_nine_gestures_each_get_a_sentence() {
        assert_eq!(
            note_for_line("demo", "created", "").as_deref(),
            Some("demo: arc created")
        );
        assert_eq!(
            note_for_line("demo", "run-through", "7").as_deref(),
            Some("demo: run declared through step 7")
        );
        assert_eq!(
            note_for_line("demo", "step-start", "1/7 The first step").as_deref(),
            Some("demo: step 1/7 started — The first step")
        );
        assert_eq!(
            note_for_line("demo", "step-done", "1/7 999353ca1").as_deref(),
            Some("demo: step 1/7 closed (999353ca1)")
        );
        assert_eq!(
            note_for_line("demo", "step-withdrawn", "2/7 A step nobody walked").as_deref(),
            Some("demo: step 2/7 withdrawn")
        );
        assert_eq!(
            note_for_line("demo", "step-reset", "2/7 Put down").as_deref(),
            Some("demo: step 2/7 parked back to pending")
        );
        assert_eq!(
            note_for_line("demo", "step-reopen", "2/7 The audit rejected it").as_deref(),
            Some("demo: step 2/7 reopened — The audit rejected it")
        );
        assert_eq!(
            note_for_line("demo", "built", "").as_deref(),
            Some("demo: marked built")
        );
        assert_eq!(
            note_for_line("demo", "audited", "").as_deref(),
            Some("demo: marked audited")
        );
        assert_eq!(
            note_for_line("demo", "999353ca1", "Step 1: The first step").as_deref(),
            Some("demo: round 999353ca1 — Step 1: The first step")
        );
    }

    #[test]
    fn the_users_reply_to_an_ask_is_painted_as_their_line() {
        assert_eq!(
            note_for_line("demo", "arc-answer", "per-host").as_deref(),
            Some("demo: you answered · per-host")
        );
        assert_eq!(command_for_line("demo", "arc-answer"), "arc answer demo");
        assert_eq!(
            note_for_line("demo", "arc-left-stopped", "").as_deref(),
            Some("demo: left stopped")
        );
        assert_eq!(
            command_for_line("demo", "arc-left-stopped"),
            "arc keep-stopped demo"
        );
        // An answer with no words is a record defect, not a line to paint.
        assert_eq!(note_for_line("demo", "arc-answer", "  "), None);
    }

    #[test]
    fn a_close_with_no_round_still_says_it_closed() {
        assert_eq!(
            note_for_line("demo", "step-done", "3/7").as_deref(),
            Some("demo: step 3/7 closed")
        );
    }

    #[test]
    fn a_teardown_is_not_a_round_even_though_its_marker_is_a_sha() {
        // The join and the discard already paint their own landing receipts.
        // Reading the terminal test after the sha test would give each of them
        // a second row calling it a round.
        assert_eq!(note_for_line("demo", "999353ca1", "joined"), None);
        assert_eq!(note_for_line("demo", "999353ca1", "joined via card"), None);
        assert_eq!(note_for_line("demo", "discarded", "via card"), None);
    }

    #[test]
    fn only_a_round_wakes_the_crossing_probe() {
        assert!(is_round("63de5762a", "Step 2: the probe"));
        assert!(!is_round("999353ca1", "joined"), "a join is a teardown");
        assert!(!is_round("crossing", "b · overlaps f.txt"));
        assert!(!is_round("crossing-conflict", "b · conflicts f.txt"));
        assert!(!is_round("-", ""), "a commit that found nothing");
    }

    #[test]
    fn the_markers_that_already_have_a_surface_paint_nothing() {
        for (marker, note) in [
            ("arc-start", "arc/plan.md"),
            ("arc-stage", "implement opus"),
            ("arc-stop", "implement idle"),
            ("arc-kind", "planned"),
            ("replayed", "onto abc1234: d->e"),
            ("verified", "clean"),
            ("-", "nothing to commit"),
        ] {
            assert_eq!(note_for_line("demo", marker, note), None, "{marker}");
        }
    }

    #[test]
    fn only_a_close_reaches_the_gates_backstop() {
        assert_eq!(closed_step("step-done", "3/7 abc1234"), Some(3));
        assert_eq!(closed_step("step-withdrawn", "4/7 A title"), Some(4));
        assert_eq!(closed_step("step-start", "3/7 A title"), None);
        assert_eq!(closed_step("step-reset", "3/7 A title"), None);
        assert_eq!(closed_step("step-reopen", "3/7 A title"), None);
        assert_eq!(closed_step("999353ca1", "Step 1"), None);
    }

    #[test]
    fn the_cursor_reads_from_zero_and_then_only_what_arrives() {
        let dir = tempfile::tempdir().expect("temp");
        let path = dir.path().join(ARC_LOG);
        std::fs::write(&path, "2026-09-01T00:00:00.000Z  demo  created  \n").expect("write");
        let mut cursors = HashMap::new();

        // A log seen for the first time is read whole. What keeps its history
        // off the card is the timestamp floor, not the cursor — a seeded
        // cursor would swallow the first line of a project opened later.
        let first = read_fresh_lines(&path, &mut cursors).unwrap();
        assert_eq!(first.len(), 1);

        std::fs::write(
            &path,
            "2026-09-01T00:00:00.000Z  demo  created  \n\
             2026-09-01T00:00:01.000Z  demo  step-start  1/7 The first step\n",
        )
        .expect("append");
        let fresh = read_fresh_lines(&path, &mut cursors).unwrap();
        assert_eq!(fresh.len(), 1);
        assert!(fresh[0].contains("step-start"), "{fresh:?}");

        // And nothing twice.
        assert!(read_fresh_lines(&path, &mut cursors).unwrap().is_empty());
    }

    #[test]
    fn only_lines_written_since_the_observer_started_are_news() {
        let floor = "2026-09-01T12:00:00.000Z";
        assert!(!is_news(
            "2026-09-01T11:59:59.999Z  demo  step-done  1/7 abc1234",
            floor
        ));
        assert!(is_news(
            "2026-09-01T12:00:00.001Z  demo  step-done  1/7 abc1234",
            floor
        ));
        // A restart reads the whole log and paints none of it, which is the
        // whole of the restart story — a fact rather than a seeded cursor.
        assert!(is_news("2026-09-01T12:00:00.000Z  demo  created  ", floor));
        // A line whose shape cannot be read is not news: nothing else in the
        // machine reads it either, and painting it would be guessing.
        assert!(!is_news("not an arc log line", floor));
        assert!(!is_news("", floor));
    }

    #[test]
    fn a_line_caught_mid_write_is_read_whole_on_the_next_wake() {
        let dir = tempfile::tempdir().expect("temp");
        let path = dir.path().join(ARC_LOG);
        std::fs::write(&path, "").expect("write");
        let mut cursors = HashMap::new();
        assert!(read_fresh_lines(&path, &mut cursors).unwrap().is_empty());

        std::fs::write(&path, "2026-09-01T00:00:01.000Z  demo  step-done  1/7").expect("half");
        assert!(
            read_fresh_lines(&path, &mut cursors).unwrap().is_empty(),
            "bytes with no newline in them are half a line"
        );

        std::fs::write(
            &path,
            "2026-09-01T00:00:01.000Z  demo  step-done  1/7 abc1234\n",
        )
        .expect("whole");
        let fresh = read_fresh_lines(&path, &mut cursors).unwrap();
        assert_eq!(fresh.len(), 1);
        assert!(fresh[0].ends_with("abc1234"), "{fresh:?}");
    }

    #[test]
    fn a_log_that_shrank_was_replaced_and_the_cursor_follows_it() {
        let dir = tempfile::tempdir().expect("temp");
        let path = dir.path().join(ARC_LOG);
        std::fs::write(&path, "2026-09-01T00:00:00.000Z  demo  created  \n").expect("write");
        let mut cursors = HashMap::new();
        assert_eq!(read_fresh_lines(&path, &mut cursors).unwrap().len(), 1);

        std::fs::write(&path, "").expect("truncate");
        assert!(read_fresh_lines(&path, &mut cursors).unwrap().is_empty());
        assert_eq!(cursors.get(&path), Some(&0));
    }

    /// The name the watch matches and the name the sweep reads are one name.
    /// A predicate that matched a file nothing resolves to would arm a watch
    /// that never fires.
    #[test]
    fn the_watched_name_is_the_arc_log() {
        assert_eq!(ARC_LOG, "arc-log.md");
    }

    /// A project whose state dir was written by a build that predates the
    /// rename still has its lines read: the sweep resolves the path rather
    /// than joining it, so the legacy file is folded forward first ([P04]).
    #[test]
    #[serial_test::serial]
    fn a_legacy_log_is_folded_forward_before_it_is_read() {
        let home = tempfile::tempdir().expect("temp");
        // SAFETY: this test is #[serial]; no other thread reads the
        // environment concurrently while it runs.
        unsafe {
            std::env::set_var("TUG_DATA_DIR", home.path());
        }
        let repo = tempfile::tempdir().expect("temp");
        let state = tugtool_core::paths::project_state_dir(repo.path());
        std::fs::create_dir_all(&state).expect("state dir");
        std::fs::write(
            state.join("dash-log.md"),
            "2026-09-01T00:00:00.000Z  demo  created  \n",
        )
        .expect("legacy log");

        let path = tugtool_core::paths::arc_log_path(repo.path());
        assert_eq!(path, state.join(ARC_LOG));

        let mut cursors = HashMap::new();
        let lines = read_fresh_lines(&path, &mut cursors).expect("read");
        assert_eq!(lines.len(), 1, "the legacy lines survived the fold");

        // And the appended line the watch would fire on is read next.
        std::fs::write(
            &path,
            "2026-09-01T00:00:00.000Z  demo  created  \n\
             2026-09-01T00:00:01.000Z  demo  step-start  1/2 First\n",
        )
        .expect("append");
        let fresh = read_fresh_lines(&path, &mut cursors).expect("read");
        assert_eq!(fresh.len(), 1);
        assert!(fresh[0].contains("step-start"));
    }

    #[test]
    fn an_absent_log_is_not_an_error() {
        let dir = tempfile::tempdir().expect("temp");
        let path = dir.path().join(ARC_LOG);
        let mut cursors = HashMap::new();
        assert!(read_fresh_lines(&path, &mut cursors).unwrap().is_empty());
        assert!(
            cursors.is_empty(),
            "the first append creates the file, and creating it is itself an event"
        );
    }

    #[test]
    fn a_line_reaches_the_cards_working_the_tree_it_came_from() {
        let root = Path::new("/checkouts/tug");
        // The root itself, and the arc worktree under it — a stage session
        // works the worktree and never the root.
        assert!(session_works_in("/checkouts/tug", root));
        assert!(session_works_in("/checkouts/tug/.tug/worktrees/demo", root));
        // A second checkout with an arc of the same name hears nothing.
        assert!(!session_works_in("/checkouts/other", root));
        // And a prefix that is not a path component is not containment.
        assert!(!session_works_in("/checkouts/tug-site", root));
    }

    /// The registry keeps the spelling a workspace was opened by; the binding
    /// row keeps the spelling the verb ran under. One repo, two names — the
    /// field case is a `/u/src/tug` symlink over `/Users/…/Mounts/u/src/tug`,
    /// and a raw prefix compare across them silenced every quiet line of the
    /// first fully-instrumented run. Membership resolves both spellings first.
    #[cfg(unix)]
    #[test]
    fn membership_survives_an_alias_spelling_of_the_root() {
        let dir = tempfile::tempdir().unwrap();
        let real = dir.path().join("repo");
        std::fs::create_dir_all(real.join(".tug/worktrees/demo")).unwrap();
        let alias = dir.path().join("alias");
        std::os::unix::fs::symlink(&real, &alias).unwrap();

        // The registry says the alias; the binding row says the real path.
        let worktree = real.join(".tug/worktrees/demo");
        assert!(session_works_in(worktree.to_str().unwrap(), &alias));
        assert!(session_works_in(real.to_str().unwrap(), &alias));
        // And the reverse arrival order resolves the same way.
        let alias_worktree = alias.join(".tug/worktrees/demo");
        assert!(session_works_in(alias_worktree.to_str().unwrap(), &real));
        // A different tree is still not a member under any spelling.
        assert!(!session_works_in("/checkouts/other", &alias));
    }

    #[test]
    fn the_rendered_command_is_verb_shaped_per_marker() {
        assert_eq!(command_for_line("demo", "step-done"), "arc step demo done");
        assert_eq!(command_for_line("demo", "created"), "arc create demo");
        assert_eq!(command_for_line("demo", "built"), "arc mark demo built");
        assert_eq!(command_for_line("demo", "999353ca1"), "arc commit demo");
    }
}
