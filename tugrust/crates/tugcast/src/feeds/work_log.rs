//! The follower that turns every open project's work log into facts, and that
//! has the keeper look over a project's cycles when the project opens.
//!
//! The record writers in `tugarc-core` append one JSON line per change to
//! `<data>/projects/<state>/work-log.jsonl`: a sketch recorded, a brief
//! recorded or committed, an arc queued, opened, joined or discarded, an entry
//! dropped. They run out of process, in `tugtool` and the skills that drive
//! it, so this watches the file by name, recursively over the project state
//! dirs, and on each wake reads what every registry-open project's log has
//! grown by and records one fact per line.
//!
//! Facts are history rather than news, so there is no timestamp floor: a log
//! is read from byte 0 the first time it is seen, and a line written while
//! this process was down is still recorded. Each fact is keyed by its line's
//! id, so reading a log again from its start records nothing twice.
//!
//! **A line whose session has no row in this instance's ledger is skipped.**
//! The ledger reads a session with no row as public, and a project is often
//! open in two instances at once, each with its own ledger; recording the
//! other instance's line here would turn its private session into a public
//! fact in this one. The instance that owns the session records it. An arc
//! line names the session that opened, joined or discarded the arc when its
//! writer knew one, and the session bound to the arc here otherwise; an arc
//! line tied to no public session leaves no fact at all, since an app-scoped
//! one would make a private session's arc public.
//!
//! Only registry-open projects are read, so an `apptest-` instance, which
//! opens scratch projects, never ingests the user's real work. A watch that
//! cannot be armed logs at `error` and stops; there is no poll fallback.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use notify::Watcher;
use tokio_util::sync::CancellationToken;
use tracing::{debug, error, info, warn};
use tugarc_core::work_log::{WorkKind, WorkLine, WorkObject};
use tugcore::instance::Paths;

use super::keeper::{KeeperQueue, KeeperWake, excerpt::wakes_picks};
use super::workspace_registry::WorkspaceRegistry;
use crate::session_ledger::SessionLedger;

/// The work log's file name, the one name this watches for.
const WORK_LOG: &str = tugarc_core::work_log::WORK_LOG;

/// The directory every project's state lives under, created if absent so
/// the watch has something to attach to before the first line exists.
fn logs_root() -> PathBuf {
    let root = tugcore::instance::base_data_dir().join("projects");
    let _ = std::fs::create_dir_all(&root);
    root
}

/// What the follower needs to run.
pub struct WorkLogContext {
    pub registry: Arc<WorkspaceRegistry>,
    pub sessions: Arc<SessionLedger>,
    pub cancel: CancellationToken,
    /// The keeper's queue, where each fresh line of a kind that wakes it adds
    /// its subjects. `None` where the keeper does not run.
    pub keeper: Option<Arc<KeeperQueue>>,
}

/// Whether `project_dir` is one of the open `roots`, compared by the state
/// dir each keeps its records in, so a worktree of an open checkout counts as
/// that checkout.
pub(crate) fn is_open(paths: &Paths, roots: &[PathBuf], project_dir: &Path) -> bool {
    let state = tugtool_core::paths::project_state_dir_at(paths, project_dir);
    roots
        .iter()
        .any(|root| tugtool_core::paths::project_state_dir_at(paths, root) == state)
}

/// Whether a write to `path` can add a line to a work log.
fn moves_a_log(path: &Path) -> bool {
    path.file_name().is_some_and(|name| name == WORK_LOG)
}

/// Watch every project's work log and record each new line as a fact.
pub async fn run_work_log_follower(ctx: WorkLogContext) {
    let root = logs_root();
    let (wake_tx, mut wake_rx) = tokio::sync::mpsc::channel::<()>(1);
    // A project opened after boot is read at once, not when its log next
    // changes: the registry wakes the same sweep, on a channel of its own
    // because an opening also has the keeper look for what its cycles lack.
    let (open_tx, mut open_rx) = tokio::sync::mpsc::channel::<()>(1);
    ctx.registry.set_work_log_open_signal(open_tx);
    // The callback runs on notify's own thread and must not block. `try_send`
    // on a depth-1 channel coalesces a burst into one pending wake.
    let watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        let Ok(event) = event else { return };
        if event.paths.iter().any(|path| moves_a_log(path)) {
            let _ = wake_tx.try_send(());
        }
    });
    let mut watcher = match watcher {
        Ok(watcher) => watcher,
        Err(err) => {
            error!(error = %err, "the work-log follower could not create a watcher — work records will leave no facts");
            return;
        }
    };
    if let Err(err) = watcher.watch(&root, notify::RecursiveMode::Recursive) {
        error!(dir = %root.display(), error = %err, "the work-log follower could not watch the project state dirs — work records will leave no facts");
        return;
    }
    info!(dir = %root.display(), "work-log follower watching");

    // `watcher` is held for the whole loop: dropping it unregisters the watch.
    let mut cursors: HashMap<PathBuf, u64> = HashMap::new();
    // One sweep before the first wake: lines written while this process was
    // down are history too.
    cursors = sweep_off_thread(&ctx, cursors, true).await;
    loop {
        let opened = tokio::select! {
            _ = ctx.cancel.cancelled() => {
                debug!("work-log follower shutting down");
                return;
            }
            received = open_rx.recv() => {
                if received.is_none() {
                    return;
                }
                true
            }
            received = wake_rx.recv() => {
                if received.is_none() {
                    return;
                }
                false
            }
        };
        cursors = sweep_off_thread(&ctx, cursors, opened).await;
    }
}

/// Run one [`sweep`] on a blocking thread: it reads files and writes the
/// ledger, neither of which belongs on the async runtime. `opened` says a
/// project opened since the last one, or that this is the first.
async fn sweep_off_thread(
    ctx: &WorkLogContext,
    cursors: HashMap<PathBuf, u64>,
    opened: bool,
) -> HashMap<PathBuf, u64> {
    let roots: Vec<PathBuf> = ctx
        .registry
        .project_dirs()
        .into_iter()
        .map(|(root, _)| root)
        .collect();
    let ledger = Arc::clone(&ctx.sessions);
    let fallback = cursors.clone();
    let keeper = ctx.keeper.clone();
    let swept = tokio::task::spawn_blocking(move || {
        let mut cursors = cursors;
        let paths = Paths::from_env();
        let keeper = keeper.as_deref();
        sweep_and_wake(&ledger, &paths, &roots, &mut cursors, keeper, opened);
        cursors
    })
    .await;
    match swept {
        Ok(cursors) => cursors,
        Err(err) => {
            warn!(error = %err, "work-log sweep failed");
            fallback
        }
    }
}

/// Run one [`sweep`] and hand the keeper what it found. The subjects are read
/// here, off the runtime, and added to the queue each once; the queue turns
/// nothing away. When a project has opened, whatever the open projects' cycles
/// hold with no turns chosen for it follows, behind those wakes.
fn sweep_and_wake(
    ledger: &SessionLedger,
    paths: &Paths,
    roots: &[PathBuf],
    cursors: &mut HashMap<PathBuf, u64>,
    keeper: Option<&KeeperQueue>,
    opened: bool,
) {
    let mut wakes = Vec::new();
    sweep(ledger, paths, roots, cursors, &mut wakes);
    let Some(keeper) = keeper else {
        return;
    };
    for wake in &wakes {
        keeper.wake(paths, wake);
    }
    if opened {
        keeper.backfill(paths, roots);
    }
}

/// Read what each project's log has grown by and record a fact per line,
/// adding to `wakes` each line recorded for the first time whose kind wakes
/// the keeper, or its choosing of turns alone. Returns how many facts were
/// recorded.
fn sweep(
    ledger: &SessionLedger,
    paths: &Paths,
    roots: &[PathBuf],
    cursors: &mut HashMap<PathBuf, u64>,
    wakes: &mut Vec<KeeperWake>,
) -> usize {
    let mut recorded = 0;
    let mut bound: Option<HashMap<String, String>> = None;
    for root in roots {
        let path = tugarc_core::work_log::work_log_path(paths, root);
        let fresh = match read_fresh_lines(&path, cursors) {
            Ok(text) => text,
            Err(err) => {
                debug!(path = %path.display(), error = %err, "work log unreadable");
                continue;
            }
        };
        for line in tugarc_core::work_log::read_lines(&fresh) {
            let bound =
                bound.get_or_insert_with(|| ledger.bound_session_by_arc().unwrap_or_default());
            let Some(session) = session_for(ledger, root, &line, bound) else {
                continue;
            };
            let fact = crate::feeds::facts_library::work_fact(&line, session.as_deref());
            match ledger.record_fact(&fact) {
                Ok(Some(_)) => {
                    recorded += 1;
                    if wakes_picks(line.kind) {
                        wakes.push(KeeperWake {
                            root: root.clone(),
                            line: line.clone(),
                        });
                    }
                }
                Ok(None) => {}
                Err(err) => warn!(error = %err, line = %line.id, "work fact write failed"),
            }
        }
    }
    recorded
}

/// The session a line's fact is recorded under: `Some(None)` for an
/// app-scoped fact, `None` for a line to skip because its session belongs to
/// another instance's ledger, or, for an arc line, because no public session
/// here can be tied to it.
fn session_for(
    ledger: &SessionLedger,
    root: &Path,
    line: &WorkLine,
    bound: &HashMap<String, String>,
) -> Option<Option<String>> {
    let arc_line = is_arc_kind(line.kind) && matches!(line.object, WorkObject::Arc { .. });
    let session = match (&line.session, &line.object) {
        (Some(session), _) => Some(session.clone()),
        (None, WorkObject::Arc { arc, .. }) if arc_line => {
            let key = tugarc_core::ops::arc_owner_key(root, arc);
            bound.get(&key).cloned()
        }
        (None, _) => None,
    };
    match session {
        None if arc_line => None,
        None => Some(None),
        Some(session) => match ledger.get(&session) {
            Ok(Some(row)) if arc_line && row.private => None,
            Ok(Some(_)) => Some(Some(session)),
            _ => None,
        },
    }
}

fn is_arc_kind(kind: WorkKind) -> bool {
    matches!(
        kind,
        WorkKind::ArcOpened | WorkKind::ArcJoined | WorkKind::ArcDiscarded
    )
}

/// The complete lines a log has grown by since the cursor, as one string.
///
/// A log seen for the first time reads from zero. Bytes after the last
/// newline are half a line and wait for the next wake; a log that shrank was
/// replaced, and the cursor moves to its end.
fn read_fresh_lines(path: &Path, cursors: &mut HashMap<PathBuf, u64>) -> std::io::Result<String> {
    use std::io::{Read, Seek, SeekFrom};

    let length = match std::fs::metadata(path) {
        Ok(meta) => meta.len(),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(String::new()),
        Err(err) => return Err(err),
    };
    let cursor = cursors.get(path).copied().unwrap_or(0);
    if length < cursor {
        cursors.insert(path.to_path_buf(), length);
        return Ok(String::new());
    }
    if length == cursor {
        return Ok(String::new());
    }
    let mut file = std::fs::File::open(path)?;
    file.seek(SeekFrom::Start(cursor))?;
    let mut tail = String::new();
    file.take(length - cursor).read_to_string(&mut tail)?;
    let Some(last) = tail.rfind('\n') else {
        return Ok(String::new());
    };
    let complete = &tail[..=last];
    cursors.insert(path.to_path_buf(), cursor + complete.len() as u64);
    Ok(complete.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::feeds::facts_library::work_fact;
    use tugarc_core::work_log::{By, Privacy};

    fn ledger_with(sessions: &[&str]) -> SessionLedger {
        let l = SessionLedger::open_in_memory().expect("ledger");
        for (i, s) in sessions.iter().enumerate() {
            l.record_spawn(
                tugcore::engine::Engine::default(),
                s,
                "ws",
                "/proj",
                &format!("card-{i}"),
                1_000,
                &format!("line-{i}"),
                None,
            )
            .unwrap();
        }
        l
    }

    /// The work facts in the ledger, leaving out the session facts a spawn
    /// records on its own.
    fn work_facts(ledger: &SessionLedger) -> Vec<crate::session_ledger::FactRow> {
        ledger
            .facts_after(0, 100)
            .unwrap()
            .into_iter()
            .filter(|f| WorkKind::ALL.iter().any(|k| k.as_str() == f.kind))
            .collect()
    }

    fn line(kind: WorkKind, object: WorkObject, detail: serde_json::Value) -> WorkLine {
        WorkLine {
            v: tugarc_core::work_log::WORK_LOG_VERSION,
            id: format!("{:016x}", kind as u8 as u64 + 1),
            at: "2026-11-27T10:00:00.000Z".into(),
            kind,
            session: Some("sess-a".into()),
            turn: None,
            object,
            detail,
        }
    }

    #[test]
    fn each_kind_records_one_fact_with_its_sentence_and_never_twice() {
        let ledger = ledger_with(&["sess-a"]);
        let cycle = || WorkObject::Cycle {
            cycle: "3f9a1c2e".into(),
            n: 2,
        };
        let arc = || WorkObject::Arc {
            arc: "alpha".into(),
            created: None,
        };
        let cases = [
            (
                line(
                    WorkKind::SketchRecorded,
                    WorkObject::Sketch {
                        sketch: "0a1b2c3d".into(),
                    },
                    serde_json::json!({ "version": 3 }),
                ),
                "sketch 0a1b2c3d recorded, version 3",
            ),
            (
                line(
                    WorkKind::BriefRecorded,
                    WorkObject::Brief {
                        brief: "11223344".into(),
                    },
                    serde_json::json!({ "path": "briefs/a.md", "title": "The store" }),
                ),
                "brief The store recorded at briefs/a.md",
            ),
            (
                line(
                    WorkKind::BriefCommitted,
                    WorkObject::Brief {
                        brief: "11223344".into(),
                    },
                    serde_json::json!({ "path": "briefs/a.md", "sha": "302d43b5d1aa" }),
                ),
                "brief briefs/a.md committed in 302d43b5",
            ),
            (
                line(
                    WorkKind::BriefSettled,
                    WorkObject::Brief {
                        brief: "11223344".into(),
                    },
                    serde_json::json!({
                        "path": "briefs/a.md",
                        "title": "The store",
                        "outcome": "replaced",
                        "replaced_by": "arc:store-two",
                    }),
                ),
                "brief The store settled replaced by arc:store-two",
            ),
            (
                line(
                    WorkKind::ArcQueued,
                    cycle(),
                    serde_json::json!({ "arc": "alpha", "brief": "11223344" }),
                ),
                "arc alpha queued as entry 2 of cycle 3f9a1c2e",
            ),
            (
                line(WorkKind::ArcOpened, arc(), serde_json::json!({})),
                "arc alpha opened",
            ),
            (
                line(
                    WorkKind::ArcJoined,
                    arc(),
                    serde_json::json!({ "sha": "302d43b5d1" }),
                ),
                "arc alpha joined",
            ),
            (
                line(WorkKind::ArcDiscarded, arc(), serde_json::json!({})),
                "arc alpha discarded",
            ),
            (
                line(
                    WorkKind::EntryDropped,
                    cycle(),
                    serde_json::json!({ "brief": "briefs/a.md" }),
                ),
                "entry 2 of cycle 3f9a1c2e dropped",
            ),
            (
                line(
                    WorkKind::ArcsStated,
                    WorkObject::Stated {
                        stated: "sess-a".into(),
                    },
                    serde_json::json!({ "arcs": ["alpha", "beta"], "source": "fence" }),
                ),
                "2 arcs stated",
            ),
            (
                line(
                    WorkKind::CycleKeep,
                    WorkObject::Cycle {
                        cycle: "3f9a1c2e".into(),
                        n: 0,
                    },
                    serde_json::json!({ "note": "that arc is not part of this run" }),
                ),
                "the keeper was asked to tend cycle 3f9a1c2e",
            ),
            (
                line(
                    WorkKind::SketchProposed,
                    WorkObject::Sketch {
                        sketch: "0a1b2c3d".into(),
                    },
                    serde_json::json!({
                        "cycle": "3f9a1c2e", "letter": "B", "follows": "A",
                        "reason": "It stands apart.",
                    }),
                ),
                "sketch B of cycle 3f9a1c2e proposed as a want of its own",
            ),
            (
                line(
                    WorkKind::SketchConfirmed,
                    WorkObject::Sketch {
                        sketch: "0a1b2c3d".into(),
                    },
                    serde_json::json!({ "cycle": "3f9a1c2e", "letter": "B", "follows": null }),
                ),
                "sketch B of cycle 3f9a1c2e confirmed as a want of its own",
            ),
            (
                line(
                    WorkKind::SketchDeclined,
                    WorkObject::Sketch {
                        sketch: "0a1b2c3d".into(),
                    },
                    serde_json::json!({ "cycle": "3f9a1c2e", "letter": "B", "follows": "A" }),
                ),
                "sketch B of cycle 3f9a1c2e keeps following A",
            ),
        ];
        assert_eq!(cases.len(), WorkKind::ALL.len(), "every kind is covered");
        for (line, text) in &cases {
            let fact = work_fact(line, line.session.as_deref());
            assert_eq!(fact.kind, line.kind.as_str());
            assert_eq!(fact.text, *text);
            assert!(
                ledger.record_fact(&fact).unwrap().is_some(),
                "{text} records"
            );
            assert!(
                ledger.record_fact(&fact).unwrap().is_none(),
                "{text} records once"
            );
        }
        assert_eq!(work_facts(&ledger).len(), cases.len());

        // A lineage act is a fact and never a wake: the keeper's wakes stay
        // the stated list, the committed brief, the ended arc and the ask.
        for kind in [
            WorkKind::SketchProposed,
            WorkKind::SketchConfirmed,
            WorkKind::SketchDeclined,
        ] {
            assert!(!wakes_picks(kind), "{} wakes nobody", kind.as_str());
        }
    }

    #[test]
    fn a_private_session_and_another_instances_session_leave_no_fact() {
        let data = tempfile::tempdir().unwrap();
        let paths = Paths::under(data.path());
        let repo = tempfile::tempdir().unwrap();
        let root = tugcore::pathform::resolve_to_claude_form(repo.path());
        let ledger = ledger_with(&["sess-a", "sess-p"]);
        ledger.set_session_private("sess-p", true).unwrap();
        let by = |s: &str| By {
            session: Some(s.into()),
            turn: None,
            privacy: Privacy::Unknown,
            segments: Vec::new(),
        };
        for session in ["sess-p", "sess-elsewhere", "sess-a"] {
            tugarc_core::work_log::append(
                &paths,
                &root,
                WorkKind::SketchRecorded,
                WorkObject::Sketch {
                    sketch: "0a1b2c3d".into(),
                },
                serde_json::json!({ "version": 1 }),
                &by(session),
            )
            .unwrap();
        }
        let mut cursors = HashMap::new();
        assert_eq!(
            sweep(
                &ledger,
                &paths,
                std::slice::from_ref(&root),
                &mut cursors,
                &mut Vec::new()
            ),
            1
        );
        let facts = work_facts(&ledger);
        assert_eq!(facts.len(), 1);
        assert_eq!(facts[0].session_id.as_deref(), Some("sess-a"));
    }

    #[test]
    fn a_sweep_reads_each_line_once_and_an_arc_line_takes_its_bound_session() {
        let data = tempfile::tempdir().unwrap();
        let paths = Paths::under(data.path());
        let repo = tempfile::tempdir().unwrap();
        let root = tugcore::pathform::resolve_to_claude_form(repo.path());
        let ledger = ledger_with(&["sess-a"]);
        let append = |n: u32| {
            tugarc_core::work_log::append(
                &paths,
                &root,
                WorkKind::SketchRecorded,
                WorkObject::Sketch {
                    sketch: "0a1b2c3d".into(),
                },
                serde_json::json!({ "version": n }),
                &By {
                    session: Some("sess-a".into()),
                    turn: None,
                    privacy: Privacy::Public,
                    segments: Vec::new(),
                },
            )
            .unwrap()
        };
        for n in 1..=3 {
            append(n);
        }
        let mut cursors = HashMap::new();
        let roots = [root.clone()];
        assert_eq!(
            sweep(&ledger, &paths, &roots, &mut cursors, &mut Vec::new()),
            3
        );
        assert_eq!(
            sweep(&ledger, &paths, &roots, &mut cursors, &mut Vec::new()),
            0,
            "nothing new"
        );
        append(4);
        append(5);
        assert_eq!(
            sweep(&ledger, &paths, &roots, &mut cursors, &mut Vec::new()),
            2,
            "only the two new lines"
        );
        assert_eq!(work_facts(&ledger).len(), 5);

        // A log read again from its start records nothing twice.
        assert_eq!(
            sweep(
                &ledger,
                &paths,
                &roots,
                &mut HashMap::new(),
                &mut Vec::new()
            ),
            0
        );

        // Reversed, 2026-11-28: an arc line tied to no session once recorded
        // as an app-scoped fact. It leaves none now, since a private
        // session's arc would otherwise read as public.
        let arc_line = |arc: &str, session: Option<&str>| {
            tugarc_core::work_log::append(
                &paths,
                &root,
                WorkKind::ArcOpened,
                WorkObject::Arc {
                    arc: arc.into(),
                    created: None,
                },
                serde_json::json!({}),
                &tugarc_core::log::acting(session),
            )
            .unwrap();
        };
        arc_line("alpha", None);
        assert_eq!(
            sweep(&ledger, &paths, &roots, &mut cursors, &mut Vec::new()),
            0,
            "an arc line tied to no session leaves no fact"
        );
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "sess-p",
                "ws",
                "/proj",
                "card-p",
                1_000,
                "line-p",
                None,
            )
            .unwrap();
        ledger.set_session_private("sess-p", true).unwrap();
        arc_line("beta", Some("sess-p"));
        assert_eq!(
            sweep(&ledger, &paths, &roots, &mut cursors, &mut Vec::new()),
            0,
            "a private session's arc leaves no fact"
        );
        arc_line("gamma", Some("sess-a"));
        assert_eq!(
            sweep(&ledger, &paths, &roots, &mut cursors, &mut Vec::new()),
            1
        );
        let facts = work_facts(&ledger);
        let opened: Vec<_> = facts.iter().filter(|f| f.kind == "arc.opened").collect();
        assert_eq!(opened.len(), 1);
        assert_eq!(opened[0].session_id.as_deref(), Some("sess-a"));
    }

    #[test]
    fn a_sweep_wakes_the_keeper_for_its_five_kinds_and_a_recorded_sketch_once() {
        let data = tempfile::tempdir().unwrap();
        let paths = Paths::under(data.path());
        let repo = tempfile::tempdir().unwrap();
        let root = tugcore::pathform::resolve_to_claude_form(repo.path());
        let ledger = ledger_with(&["sess-a"]);
        let by = By {
            session: Some("sess-a".into()),
            turn: None,
            privacy: Privacy::Public,
            segments: Vec::new(),
        };
        for kind in WorkKind::ALL {
            let object = match kind {
                WorkKind::SketchRecorded => WorkObject::Sketch {
                    sketch: "0a1b2c3d".into(),
                },
                WorkKind::BriefRecorded | WorkKind::BriefCommitted | WorkKind::BriefSettled => {
                    WorkObject::Brief {
                        brief: "11223344".into(),
                    }
                }
                WorkKind::ArcOpened | WorkKind::ArcJoined | WorkKind::ArcDiscarded => {
                    WorkObject::Arc {
                        arc: "alpha".into(),
                        created: None,
                    }
                }
                WorkKind::ArcsStated => WorkObject::Stated {
                    stated: "sess-a".into(),
                },
                _ => WorkObject::Cycle {
                    cycle: "3f9a1c2e".into(),
                    n: 1,
                },
            };
            tugarc_core::work_log::append(&paths, &root, kind, object, serde_json::json!({}), &by)
                .unwrap();
        }
        let roots = [root.clone()];
        let mut cursors = HashMap::new();
        let mut wakes = Vec::new();
        assert_eq!(
            sweep(&ledger, &paths, &roots, &mut cursors, &mut wakes),
            WorkKind::ALL.len()
        );
        let mut kinds: Vec<&str> = wakes.iter().map(|w| w.line.kind.as_str()).collect();
        kinds.sort();
        assert_eq!(
            kinds,
            [
                "arc.discarded",
                "arc.joined",
                "arcs.stated",
                "brief.committed",
                "cycle.keep",
                "sketch.recorded"
            ]
        );
        // The recorded sketch is there for the choosing of turns alone.
        let tends = |w: &&KeeperWake| crate::feeds::keeper::wakes_keeper(w.line.kind);
        assert_eq!(wakes.iter().filter(tends).count(), 5);
        assert!(wakes.iter().all(|w| w.root == root));

        // Read again from its start: every fact is already recorded.
        let mut again = Vec::new();
        sweep(&ledger, &paths, &roots, &mut HashMap::new(), &mut again);
        assert!(again.is_empty(), "a line already recorded wakes nothing");
    }

    /// Opening a project has the keeper choose for work that was there before
    /// it; a sweep for a changed log does not look the project over again.
    #[test]
    fn an_opened_project_is_looked_over_and_a_changed_log_is_not() {
        let data = tempfile::tempdir().unwrap();
        let paths = Paths::under(data.path());
        let repo = tempfile::tempdir().unwrap();
        let root = tugcore::pathform::resolve_to_claude_form(repo.path());
        let ledger = ledger_with(&[]);
        let sketch = tugarc_core::sketch::record_free_sketch(
            &paths,
            &root,
            "# Sketch\n\nA look.\n",
            None,
            &By::none(),
            tugarc_core::sketch::Written::AtTheTime,
        )
        .unwrap();
        let cycle = tugarc_core::cycle::create_cycle(&paths, &root, "Run", None).unwrap();
        tugarc_core::cycle::add_sketch(&paths, &root, &cycle.id, &sketch.id, None).unwrap();
        let queue = KeeperQueue::default();
        let mut cursors = HashMap::new();
        let mut run = |keeper, opened| {
            let roots = [root.clone()];
            sweep_and_wake(&ledger, &paths, &roots, &mut cursors, keeper, opened);
            queue.picks_waiting()
        };
        // The lines it left are read, and wake nobody here.
        run(None, true);
        assert_eq!(run(Some(&queue), false), 0);
        assert_eq!(run(Some(&queue), true), 1);
    }

    #[test]
    fn the_watched_name_is_the_work_log() {
        assert_eq!(WORK_LOG, "work-log.jsonl");
        assert!(moves_a_log(Path::new("/data/projects/abc/work-log.jsonl")));
        assert!(!moves_a_log(Path::new(
            "/data/projects/abc/work-log.jsonl.lock"
        )));
    }
}
